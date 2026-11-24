import type { NetworkStack } from "tcpip";
import {
  InspectorError,
  type ContainerInspector,
  type InspectorCheckResults,
  type InspectorErrorPayload,
  type InspectorFsExportResult,
  type InspectorFsImportRequest,
  type InspectorFsList,
  type InspectorFsRead,
  type InspectorFsStat,
  type InspectorHealth,
  type InspectorPort,
  type InspectorProcess,
  type InspectorRuntimeCheckEntry,
  type InspectorShellExecRequest,
  type InspectorShellExecResult,
} from "./container-inspector-protocol.ts";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_FILES = 1 << 20;

interface InspectorClientOptions {
  stack: NetworkStack;
  host: string;
  port: number;
  token: string;
}

interface HttpResponse {
  status: number;
  body: string;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encodeTextBase64(value: string): string {
  return encodeBase64(new TextEncoder().encode(value));
}

function decodeTextBase64(value: string): string {
  return new TextDecoder().decode(decodeBase64(value));
}

function normalizeError(payload: InspectorErrorPayload, status: number): InspectorError {
  const code = payload.error?.code;
  return new InspectorError(
    code === "UNAUTHORIZED" || code === "INVALID_ARGUMENT" || code === "NOT_FOUND"
      || code === "PATH_DENIED" || code === "BODY_TOO_LARGE" || code === "ALREADY_EXISTS"
      || code === "WRITE_FAILED" ? code : "TRANSPORT_ERROR",
    payload.error?.message ?? `inspector request failed (${status})`,
    status,
  );
}

function formBody(values: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

function parseHttpResponse(raw: string): HttpResponse {
  const split = raw.indexOf("\r\n\r\n");
  const headerText = split >= 0 ? raw.slice(0, split) : raw;
  const body = split >= 0 ? raw.slice(split + 4) : "";
  const statusLine = headerText.split("\r\n", 1)[0] ?? "";
  const status = Number(statusLine.split(" ")[1] ?? 0);
  return { status, body };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new InspectorError("TIMEOUT", `${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * HTTP/JSON client over the browser virtual NIC. The guest agent is a BusyBox nc
 * handler, so requests use a form body and base64 for binary payloads.
 */
export class ContainerInspectorClient implements ContainerInspector {
  private readonly stack: NetworkStack;
  readonly host: string;
  readonly port: number;
  private readonly token: string;

  constructor(options: InspectorClientOptions) {
    this.stack = options.stack;
    this.host = options.host;
    this.port = options.port;
    this.token = options.token;
  }

  private async request(
    action: string,
    query: Record<string, string | number | undefined> = {},
    body?: Record<string, string | number | boolean | undefined>,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<string> {
    if (!this.token) throw new InspectorError("UNAUTHORIZED", "inspector token is missing");
    const search = new URLSearchParams({ action });
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) search.set(key, String(value));
    }
    const path = `/cgi-bin/inspector?${search.toString()}`;
    const payload = body ? formBody(body) : "";
    const connection = await withTimeout(
      this.stack.tcp.connect({ host: this.host, port: this.port }),
      timeoutMs,
      "inspector connect",
    );
    try {
      const writer = connection.writable.getWriter();
      const request = [
        `POST ${path} HTTP/1.1`,
        `Host: ${this.host}:${this.port}`,
        `Authorization: Bearer ${this.token}`,
        "Content-Type: application/x-www-form-urlencoded",
        `Content-Length: ${new TextEncoder().encode(payload).length}`,
        "Connection: close",
        "",
        payload,
      ].join("\r\n");
      await withTimeout(writer.write(new TextEncoder().encode(request)), timeoutMs, "inspector write");
      await writer.close().catch(() => undefined);
      const reader = connection.readable.getReader();
      const decoder = new TextDecoder();
      let text = "";
      try {
        for (;;) {
          const { done, value } = await withTimeout(reader.read(), timeoutMs, "inspector read");
          if (done) break;
          text += decoder.decode(value, { stream: true });
        }
      } catch (error) {
        if (error instanceof InspectorError) throw error;
        // tcpip may surface a stream error when the peer closes; the body is still valid.
        if (!text.includes("\r\n\r\n")) throw error;
      } finally {
        try { reader.releaseLock(); } catch { /* already released */ }
      }
      const response = parseHttpResponse(text);
      if (response.status !== 200) {
        let payloadJson: InspectorErrorPayload = {};
        try { payloadJson = JSON.parse(response.body) as InspectorErrorPayload; } catch { /* fall through */ }
        throw normalizeError(payloadJson, response.status);
      }
      return response.body;
    } catch (error) {
      if (error instanceof InspectorError) throw error;
      throw new InspectorError("TRANSPORT_ERROR", error instanceof Error ? error.message : String(error));
    } finally {
      await connection.close().catch(() => undefined);
    }
  }

  private async json<T>(action: string, query?: Record<string, string | number | undefined>, body?: Record<string, string | number | boolean | undefined>, timeoutMs?: number): Promise<T> {
    const text = await this.request(action, query, body, timeoutMs);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new InspectorError("TRANSPORT_ERROR", `invalid inspector JSON: ${text.slice(0, 200)}`);
    }
  }

  async health(): Promise<InspectorHealth> {
    return this.json<InspectorHealth>("health");
  }

  async listProcesses(): Promise<InspectorProcess[]> {
    return (await this.json<{ processes: InspectorProcess[] }>("processes")).processes;
  }

  async listPorts(): Promise<InspectorPort[]> {
    return (await this.json<{ ports: InspectorPort[] }>("ports")).ports;
  }

  async stat(path: string): Promise<InspectorFsStat> {
    return this.json<InspectorFsStat>("stat", { path });
  }

  async listDir(path: string, opts: { limit?: number } = {}): Promise<InspectorFsList> {
    const result = await this.json<InspectorFsList>("list", { path });
    if (opts.limit && result.entries.length > opts.limit) result.entries = result.entries.slice(0, opts.limit);
    return result;
  }

  async readFile(path: string, opts: { maxBytes?: number } = {}): Promise<InspectorFsRead> {
    return this.json<InspectorFsRead>("read", { path, maxBytes: opts.maxBytes ?? DEFAULT_MAX_FILES });
  }

  async importFile(req: InspectorFsImportRequest): Promise<{ ok: boolean; path: string }> {
    return this.json<{ ok: boolean; path: string }>("import", undefined, {
      path: req.path,
      content64: req.contentBase64,
      mkdirp: req.mkdirp ? 1 : 0,
      overwrite: req.overwrite ? 1 : 0,
    });
  }

  async exportFile(req: { path: string; maxBytes?: number }): Promise<InspectorFsExportResult> {
    return this.json<InspectorFsExportResult>("export", { path: req.path });
  }

  async exec(req: InspectorShellExecRequest): Promise<InspectorShellExecResult> {
    const result = await this.json<{
      stdoutBase64: string;
      stderrBase64: string;
      exitCode: number;
      timedOut: boolean;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
      durationMs: number;
    }>("exec", undefined, {
      cmd64: encodeTextBase64(req.cmd),
      stdin64: req.stdin !== undefined ? encodeTextBase64(req.stdin) : undefined,
      cwd: req.cwd,
      timeoutMs: req.timeoutMs,
      maxStdoutBytes: req.maxStdoutBytes,
      maxStderrBytes: req.maxStderrBytes,
    }, req.timeoutMs + 2_000);
    return {
      stdout: decodeTextBase64(result.stdoutBase64),
      stderr: decodeTextBase64(result.stderrBase64),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stdoutTruncated: result.stdoutTruncated,
      stderrTruncated: result.stderrTruncated,
      durationMs: result.durationMs,
    };
  }

  async checkGoals(checks: InspectorRuntimeCheckEntry[]): Promise<InspectorCheckResults> {
    const results: InspectorCheckResults = {};
    // BusyBox nc -e serves one connection at a time; keep checks sequential.
    for (const entry of checks) {
      try {
        results[entry.id] = await this.evaluate(entry);
      } catch {
        results[entry.id] = false;
      }
    }
    return results;
  }

  private async evaluate(entry: InspectorRuntimeCheckEntry): Promise<boolean> {
    const check = entry.check;
    switch (check.kind) {
      case "file-exists":
        return (await this.stat(check.path)).exists;
      case "file-contains": {
        const file = await this.readFile(check.path, { maxBytes: DEFAULT_MAX_FILES });
        return decodeTextBase64(file.contentBase64).includes(check.value);
      }
      case "file-sha256": {
        const file = await this.readFile(check.path, { maxBytes: DEFAULT_MAX_FILES });
        const bytes = decodeBase64(file.contentBase64);
        const digest = await crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer);
        const actual = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return actual === check.sha256.toLowerCase();
      }
      case "port-listening": {
        const ports = await this.listPorts();
        return ports.some((port) => port.port === check.port
          && (check.protocol === undefined || port.protocol === check.protocol)
          && (port.state === undefined || port.state === "listen"));
      }
      case "process-match": {
        const processes = await this.listProcesses();
        const pattern = new RegExp(check.pattern, check.flags);
        return processes.some((process) => pattern.test(process.command) || pattern.test(process.name ?? ""));
      }
      default: {
        const exhaustive: never = check;
        throw new InspectorError("INVALID_ARGUMENT", `unsupported runtime check: ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  async close(): Promise<void> {
    // HTTP/1.1 requests close their own TCP connections; there is no inspector server handle.
  }
}

export { decodeBase64, decodeTextBase64, encodeBase64, encodeTextBase64 };
