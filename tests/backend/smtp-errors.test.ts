import { afterEach, describe, expect, it, vi } from "vitest";
import { SmtpError } from "../../src/lib/mail/errors";
import { sendSmtpMessage } from "../../src/lib/mail/smtp-protocol";
import { SMTP_TIMEOUT_MS } from "../../src/lib/mail/smtp-session";
import { FakeSocket, smtpConfig, successfulReplies } from "./smtp-fixture";

const message = { to: "learner@example.test", subject: "Reset", text: "Reset link" };
const noAuth = smtpConfig({ user: undefined, password: undefined });
afterEach(() => { vi.useRealTimers(); });

describe("SMTP 错误分类与超时", () => {
  it("连接异常归类为 SMTP_CONNECTION，且不暴露原始错误", async () => {
    await expect(sendSmtpMessage(noAuth, message, () => {
      throw new Error("secret socket detail");
    })).rejects.toMatchObject({ code: "SMTP_CONNECTION", message: "SMTP transport failed" });
  });

  it("12 秒读取超时归类为 SMTP_TIMEOUT", async () => {
    vi.useFakeTimers();
    const socket = new FakeSocket([], new Promise(() => {}));
    const pending = sendSmtpMessage(noAuth, message, () => socket);
    const assertion = expect(pending).rejects.toMatchObject({ code: "SMTP_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(SMTP_TIMEOUT_MS);
    await assertion;
    expect(socket.closed).toBe(true);
  });

  it("AUTH 拒绝归类为 SMTP_AUTHENTICATION，不返回服务器原始响应", async () => {
    const socket = new FakeSocket([
      "220 smtp.example.test ESMTP", "250-smtp.example.test", "250 AUTH PLAIN",
      "535 5.7.8 Authentication credentials invalid",
    ]);
    await expect(sendSmtpMessage(smtpConfig(), message, () => socket))
      .rejects.toMatchObject({ code: "SMTP_AUTHENTICATION" });
    await expect(sendSmtpMessage(smtpConfig(), message, () => new FakeSocket([
      "220 smtp.example.test ESMTP", "250-smtp.example.test", "250 AUTH PLAIN",
      "535 5.7.8 Authentication credentials invalid",
    ]))).rejects.not.toThrow("credentials invalid");
  });

  it("RCPT 拒绝归类为 SMTP_RECIPIENT_REJECTED", async () => {
    const replies = successfulReplies("NONE");
    replies[4] = "550 5.1.1 Recipient rejected";
    const socket = new FakeSocket(replies);
    await expect(sendSmtpMessage(noAuth, message, () => socket))
      .rejects.toMatchObject({ code: "SMTP_RECIPIENT_REJECTED" });
  });

  it("587 未广告 STARTTLS 时拒绝升级", async () => {
    const socket = new FakeSocket(["220 smtp.example.test ESMTP", "250 smtp.example.test"]);
    await expect(sendSmtpMessage(smtpConfig({ port: 587, secure: "starttls" }), message, () => socket))
      .rejects.toMatchObject({ code: "SMTP_STARTTLS" });
  });

  it("非法问候或配置错误分别归类为连接/配置错误", async () => {
    const socket = new FakeSocket(["not-an-smtp-greeting"]);
    await expect(sendSmtpMessage(noAuth, message, () => socket))
      .rejects.toMatchObject({ code: "SMTP_CONNECTION" });
    expect(new SmtpError("SMTP_CONFIGURATION").code).toBe("SMTP_CONFIGURATION");
  });
});
