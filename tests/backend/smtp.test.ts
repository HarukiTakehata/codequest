import { describe, expect, it } from "vitest";
import { base64Text, rfc2047 } from "../../src/lib/mail/message";
import { sendSmtpMessage } from "../../src/lib/mail/smtp-protocol";
import type { MailMessage } from "../../src/lib/mail/transport";
import { FakeSocket, smtpConfig, successfulReplies } from "./smtp-fixture";

const message: MailMessage = {
  to: "learner@example.test", subject: "密码重置 / Password reset", text: "Hello\n.reset link",
};

describe("Workers SMTP 协议（fake socket，无网络）", () => {
  it("465 使用隐式 TLS、AUTH PLAIN，并生成 RFC2047/base64 纯文本 MIME", async () => {
    const socket = new FakeSocket(successfulReplies("PLAIN"));
    const calls: unknown[] = [];
    await sendSmtpMessage(smtpConfig(), message, (address, options) => {
      calls.push({ address, options });
      return socket;
    });
    expect(calls).toEqual([{
      address: { hostname: "smtp.example.test", port: 465 },
      options: { secureTransport: "on", allowHalfOpen: false },
    }]);
    expect(socket.writes[0]).toBe("EHLO smtp.example.test\r\n");
    expect(socket.writes[1]).toMatch(/^AUTH PLAIN /);
    expect(atob(socket.writes[1]!.trim().slice("AUTH PLAIN ".length))).toBe("\0smtp-user\0smtp-pass");
    expect(socket.writes[2]).toBe("MAIL FROM:<no-reply@example.test>\r\n");
    expect(socket.writes[3]).toBe("RCPT TO:<learner@example.test>\r\n");
    expect(socket.writes[4]).toBe("DATA\r\n");
    expect(socket.writes[5]).toContain(`Subject: ${rfc2047(message.subject)}`);
    expect(socket.writes[5]).toContain("Content-Type: text/plain; charset=utf-8");
    expect(socket.writes[5]).toContain(base64Text(message.text));
    expect(socket.writes[6]).toBe("QUIT\r\n");
    expect(socket.closed).toBe(true);
  });

  it("587 先 EHLO/STARTTLS，再升级并重新 EHLO，使用 AUTH LOGIN", async () => {
    const initial = new FakeSocket([
      "220 smtp.example.test ESMTP", "250-smtp.example.test",
      "250-STARTTLS", "250 AUTH LOGIN", "220 Ready to start TLS",
    ]);
    const upgraded = new FakeSocket(successfulReplies("LOGIN").slice(1));
    initial.upgraded = upgraded;
    await sendSmtpMessage(smtpConfig({ port: 587, secure: "starttls" }), message, (_address, options) => {
      expect(options.secureTransport).toBe("starttls");
      return initial;
    });
    expect(initial.writes).toEqual(["EHLO smtp.example.test\r\n", "STARTTLS\r\n"]);
    expect(initial.tlsOptions).toEqual({ expectedServerHostname: "smtp.example.test" });
    expect(upgraded.writes[0]).toBe("EHLO smtp.example.test\r\n");
    expect(upgraded.writes[1]).toBe("AUTH LOGIN\r\n");
    expect(atob(upgraded.writes[2]!.trim())).toBe("smtp-user");
    expect(atob(upgraded.writes[3]!.trim())).toBe("smtp-pass");
    expect(upgraded.closed).toBe(true);
  });

  it("none 仅显式配置时使用明文，无凭据时不发送 AUTH", async () => {
    const socket = new FakeSocket(successfulReplies("NONE"));
    const modes: string[] = [];
    await sendSmtpMessage(smtpConfig({
      port: 2525, secure: "none", user: undefined, password: undefined,
    }), message, (_address, options) => {
      modes.push(options.secureTransport);
      return socket;
    });
    expect(modes).toEqual(["off"]);
    expect(socket.writes.some((line) => line.startsWith("AUTH "))).toBe(false);
    expect(socket.writes[3]).toBe("DATA\r\n");
  });

  it("可选 HTML 使用 multipart/alternative，文本与 HTML 均 base64 编码", async () => {
    const socket = new FakeSocket(successfulReplies("NONE"));
    await sendSmtpMessage(smtpConfig({ user: undefined, password: undefined }), {
      ...message, html: "<p>Hello</p>\n<p>Reset</p>",
    }, () => socket);
    const wire = socket.writes[4]!;
    expect(wire).toContain("Content-Type: multipart/alternative");
    expect(wire).toContain("Content-Type: text/plain; charset=utf-8");
    expect(wire).toContain("Content-Type: text/html; charset=utf-8");
    expect(wire).toContain(base64Text(message.text));
    expect(wire).toContain(base64Text("<p>Hello</p>\n<p>Reset</p>"));
  });
});
