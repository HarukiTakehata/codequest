import { SmtpError, type SmtpErrorCode } from "./errors";

export const SMTP_TIMEOUT_MS = 12_000;
const MAX_REPLY_BYTES = 1024 * 1024;

export interface MailSocket {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  readonly opened: Promise<unknown>;
  close(): Promise<void>;
  startTls(options?: { expectedServerHostname?: string }): MailSocket;
}

export type SocketConnect = (
  address: { hostname: string; port: number },
  options: { secureTransport: string; allowHalfOpen: boolean },
) => MailSocket | Promise<MailSocket>;

export function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SmtpError("SMTP_TIMEOUT", `${label} timed out`)), SMTP_TIMEOUT_MS);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

export class SmtpSession {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buffer = new Uint8Array(0);
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(private socket: MailSocket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  upgrade(socket: MailSocket): void {
    this.releaseLocks();
    this.socket = socket;
    this.buffer = new Uint8Array(0);
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  private releaseLocks(): void {
    try { this.reader.releaseLock(); } catch { /* STARTTLS 可能已关闭旧流。 */ }
    try { this.writer.releaseLock(); } catch { /* STARTTLS 可能已关闭旧流。 */ }
  }

  async close(): Promise<void> {
    this.releaseLocks();
    await this.socket.close().catch(() => {});
  }

  async send(line: string): Promise<void> {
    await withTimeout(this.writer.write(this.encoder.encode(`${line}\r\n`)), "SMTP write");
  }

  private async readLine(): Promise<string> {
    for (;;) {
      const index = this.buffer.indexOf(0x0a);
      if (index >= 0) {
        let line = this.decoder.decode(this.buffer.subarray(0, index));
        this.buffer = this.buffer.subarray(index + 1);
        return line.endsWith("\r") ? line.slice(0, -1) : line;
      }
      if (this.buffer.length > MAX_REPLY_BYTES) throw new SmtpError("SMTP_PROTOCOL");
      const { value, done } = await withTimeout(this.reader.read(), "SMTP read");
      if (done) throw new SmtpError("SMTP_CONNECTION");
      if (value) {
        const merged = new Uint8Array(this.buffer.length + value.length);
        merged.set(this.buffer);
        merged.set(value, this.buffer.length);
        this.buffer = merged;
      }
    }
  }

  async reply(expected: number[], failure: SmtpErrorCode = "SMTP_PROTOCOL"): Promise<string[]> {
    const lines: string[] = [];
    for (;;) {
      const line = await this.readLine();
      lines.push(line);
      if (lines.length > 100) throw new SmtpError("SMTP_PROTOCOL");
      if (!/^\d{3}-/.test(line)) {
        const code = Number.parseInt(line.slice(0, 3), 10);
        if (!/^\d{3}(?: |$)/.test(line) || !expected.includes(code)) throw new SmtpError(failure);
        return lines;
      }
    }
  }
}
