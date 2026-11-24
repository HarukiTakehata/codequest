import type { SmtpConfig } from "../../src/lib/mail/config";
import type { MailSocket } from "../../src/lib/mail/smtp-session";

export class FakeSocket implements MailSocket {
  readonly writes: string[] = [];
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  readonly opened: Promise<unknown>;
  tlsOptions?: { expectedServerHostname?: string };
  closed = false;
  upgraded?: FakeSocket;

  constructor(responses: string[], opened: Promise<unknown> = Promise.resolve({})) {
    this.opened = opened;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const response of responses) controller.enqueue(encoder.encode(`${response}\r\n`));
        controller.close();
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => { this.writes.push(decoder.decode(chunk)); },
    });
  }

  startTls(options?: { expectedServerHostname?: string }): MailSocket {
    this.tlsOptions = options;
    return this.upgraded ?? this;
  }

  async close(): Promise<void> { this.closed = true; }
}

export function smtpConfig(overrides: Partial<SmtpConfig> = {}): SmtpConfig {
  return {
    host: "smtp.example.test", port: 465, secure: "tls",
    user: "smtp-user", password: "smtp-pass", from: "CodeQuest <no-reply@example.test>",
    ...overrides,
  };
}

export function successfulReplies(auth: "PLAIN" | "LOGIN" | "NONE" = "PLAIN"): string[] {
  const replies = ["220 smtp.example.test ESMTP", "250-smtp.example.test"];
  if (auth === "PLAIN") replies.push("250 AUTH PLAIN LOGIN", "235 2.7.0 Authentication successful");
  if (auth === "LOGIN") replies.push("250 AUTH LOGIN");
  if (auth === "LOGIN") replies.push("334 VXNlcm5hbWU6", "334 UGFzc3dvcmQ6", "235 2.7.0 Authentication successful");
  if (auth === "NONE") replies.push("250 OK");
  replies.push("250 2.1.0 Sender OK", "250 2.1.5 Recipient OK", "354 End data with <CR><LF>.<CR><LF>", "250 2.0.0 Queued");
  return replies;
}
