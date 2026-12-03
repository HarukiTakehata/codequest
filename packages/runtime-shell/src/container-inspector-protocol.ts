/** Stable internal contract for the c2w Container Net Inspector. */
export type InspectorFsKind = "file" | "dir" | "symlink" | "other";

export interface InspectorHealth {
  ok: boolean;
  version?: string;
}

export interface InspectorProcess {
  pid: number;
  ppid?: number;
  name?: string;
  command: string;
  state?: string;
}

export interface InspectorPort {
  protocol: "tcp" | "udp";
  address: string;
  port: number;
  state?: "listen" | "established" | string;
  pid?: number;
  command?: string;
}

export interface InspectorFsStat {
  path: string;
  exists: boolean;
  kind?: InspectorFsKind;
  size?: number;
  mode?: string;
  mtimeMs?: number;
}

export interface InspectorFsEntry {
  name: string;
  kind?: InspectorFsKind;
  size?: number;
}

export interface InspectorFsList {
  path: string;
  entries: InspectorFsEntry[];
}

export interface InspectorFsRead {
  path: string;
  size: number;
  truncated: boolean;
  contentBase64: string;
}

export interface InspectorFsImportRequest {
  path: string;
  contentBase64: string;
  mode?: string;
  mkdirp?: boolean;
  overwrite?: boolean;
}

export interface InspectorFsExportResult {
  path: string;
  size: number;
  format: "raw-base64";
  contentBase64: string;
}

export interface InspectorShellExecRequest {
  /** Shell command string. The client uses `/bin/sh -c` inside the guest. */
  cmd: string;
  cwd?: string;
  stdin?: string;
  timeoutMs: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
}

export interface InspectorShellExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
}

/** Final runtime conditions that participate in the classic verdict. */
export type InspectorRuntimeCheck =
  | { kind: "file-exists"; path: string }
  | { kind: "file-contains"; path: string; value: string }
  | { kind: "file-sha256"; path: string; sha256: string }
  | { kind: "port-listening"; port: number; protocol?: "tcp" | "udp" }
  | { kind: "process-match"; pattern: string; flags?: string };

export interface InspectorRuntimeCheckEntry {
  id: string;
  name?: string;
  check: InspectorRuntimeCheck;
}

export type InspectorCheckResults = Record<string, boolean>;

export interface ContainerInspector {
  health(): Promise<InspectorHealth>;
  listProcesses(): Promise<InspectorProcess[]>;
  listPorts(): Promise<InspectorPort[]>;
  stat(path: string): Promise<InspectorFsStat>;
  listDir(path: string, opts?: { limit?: number }): Promise<InspectorFsList>;
  readFile(path: string, opts?: { maxBytes?: number }): Promise<InspectorFsRead>;
  importFile(req: InspectorFsImportRequest): Promise<{ ok: boolean; path: string }>;
  exportFile(req: { path: string; maxBytes?: number }): Promise<InspectorFsExportResult>;
  exec(req: InspectorShellExecRequest): Promise<InspectorShellExecResult>;
  checkGoals(checks: InspectorRuntimeCheckEntry[]): Promise<InspectorCheckResults>;
  close(): Promise<void>;
}

export type InspectorErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "PATH_DENIED"
  | "BODY_TOO_LARGE"
  | "ALREADY_EXISTS"
  | "WRITE_FAILED"
  | "TRANSPORT_ERROR"
  | "TIMEOUT";

export class InspectorError extends Error {
  readonly code: InspectorErrorCode;
  readonly status?: number;
  constructor(code: InspectorErrorCode, message: string, status?: number) {
    super(message);
    this.name = "InspectorError";
    this.code = code;
    this.status = status;
  }
}

export interface InspectorErrorPayload {
  error?: { code?: string; message?: string };
}
