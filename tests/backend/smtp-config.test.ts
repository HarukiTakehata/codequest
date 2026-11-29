import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:sockets", () => ({ connect: vi.fn() }));

import { readSmtpConfig } from "../../src/lib/mail/config";
import { SmtpError } from "../../src/lib/mail/errors";
import { createSmtpTransport } from "../../src/lib/mail/smtp";
import type { Env } from "../../src/types";
import { FakeSocket, successfulReplies } from "./smtp-fixture";

const env = (values: Partial<Env>) => ({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test", ...values }) as Env;

describe("SMTP env 配置解析", () => {
  it("默认 587 STARTTLS，465 隐式 TLS，none 必须显式配置", () => {
    expect(readSmtpConfig(env({}))).toMatchObject({ port: 587, secure: "starttls" });
    expect(readSmtpConfig(env({ SMTP_PORT: "465" }))).toMatchObject({ port: 465, secure: "tls" });
    expect(readSmtpConfig(env({ SMTP_PORT: 2525, SMTP_SECURE: "none" }))).toMatchObject({ secure: "none" });
  });

  it("密码保留首尾空格，USER/PASS 必须成对出现", () => {
    expect(readSmtpConfig(env({ SMTP_USER: "user", SMTP_PASS: " pass " }))?.password).toBe(" pass ");
    expect(() => readSmtpConfig(env({ SMTP_USER: "user" }))).toThrow(SmtpError);
  });

  it("缺少 HOST/FROM 视为未配置，不退回 ConsoleMailer", () => {
    expect(readSmtpConfig({} as Env)).toBeNull();
    expect(readSmtpConfig(env({ SMTP_FROM: undefined }))).toBeNull();
  });

  it("拒绝 Cloudflare 封禁的 25、非法端口与加密模式", () => {
    for (const values of [
      { SMTP_PORT: "25" }, { SMTP_PORT: "0" }, { SMTP_PORT: "65536" }, { SMTP_SECURE: "invalid" },
    ]) {
      expect(() => readSmtpConfig(env(values as Partial<Env>))).toThrow(SmtpError);
    }
  });

  it("createSmtpTransport 接收已解析配置并调用注入 socket", async () => {
    const socket = new FakeSocket(successfulReplies("NONE"));
    const config = readSmtpConfig(env({ SMTP_PORT: "465", SMTP_SECURE: "tls" }));
    const transport = createSmtpTransport(config, () => socket);
    await transport.send({ to: "learner@example.test", subject: "Reset", text: "Reset link" });
    expect(socket.writes[0]).toBe("EHLO smtp.example.test\r\n");
    expect(socket.writes[1]).toBe("MAIL FROM:<noreply@example.test>\r\n");
  });
});
