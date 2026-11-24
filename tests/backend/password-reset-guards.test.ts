import { afterEach, describe, expect, it, vi } from "vitest";
import { SmtpError } from "../../src/lib/mail/errors";
import {
  CapturingMailTransport, fixture, NEW_PASSWORD, resetToken, seedUser,
} from "./password-reset-fixture";
import type { SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) db.sqlite.close();
});
const make = (transport = new CapturingMailTransport(), overrides = {}) => {
  const f = fixture(overrides, transport);
  dbs.push(f.db);
  return { ...f, transport };
};

describe("忘记密码防护", () => {
  it("SMTP 未配置时统一 200、不生成 token，并记录脱敏审计/日志", async () => {
    const f = fixture();
    dbs.push(f.db);
    await seedUser(f);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM password_resets").get()?.n).toBe(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_auth_events WHERE event_type = 'mail_not_configured'").get()?.n)
      .toBe(1);
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ level: "warn", event: "MAIL_NOT_CONFIGURED" }));
  });

  it("停用账号与不存在账号一样不发送、不生成 token", async () => {
    const f = make();
    await seedUser(f, "disabled@example.test", "disabled");
    const disabled = await f.call("/api/v1/auth/forgot-password", { email: "disabled@example.test" });
    const missing = await f.call("/api/v1/auth/forgot-password", { email: "missing@example.test" });
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual(await missing.json());
    expect(f.transport.messages).toHaveLength(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM password_resets").get()?.n).toBe(0);
  });

  it("发送失败立即使 token 失效，日志不含 token 或密码", async () => {
    const transport = new CapturingMailTransport(new SmtpError("SMTP_CONNECTION"));
    const f = make(transport);
    await seedUser(f);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" })).status).toBe(200);
    const token = resetToken(transport.messages[0]);
    expect(f.db.sqlite.prepare("SELECT used_at FROM password_resets").get()?.used_at).not.toBeNull();
    expect((await f.call("/api/v1/auth/reset-password", { token, new_password: NEW_PASSWORD })).status).toBe(400);
    expect(JSON.stringify(error.mock.calls)).not.toContain(token);
    expect(JSON.stringify(error.mock.calls)).not.toContain("old-password-123");
  });

  it("同用户新请求使旧 token 失效", async () => {
    const f = make();
    await seedUser(f);
    await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    const oldToken = resetToken(f.transport.messages[0]);
    await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    const newToken = resetToken(f.transport.messages[1]);
    expect(newToken).not.toBe(oldToken);
    expect((await f.call("/api/v1/auth/reset-password", { token: oldToken, new_password: NEW_PASSWORD })).status).toBe(400);
    expect((await f.call("/api/v1/auth/reset-password", { token: newToken, new_password: NEW_PASSWORD })).status).toBe(200);
  });

  it("未配置 LEARNER_URL 时使用服务自身 origin；伪造 Origin 被拒绝且不进入链接", async () => {
    const f = make(new CapturingMailTransport(), { LEARNER_URL: undefined });
    await seedUser(f);
    await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    expect(f.transport.messages[0]!.text).toContain("https://test.local/reset?token=");
    expect(f.transport.messages[0]!.text).not.toContain("evil.example.test");

    const forged = await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" }, {
      origin: "https://evil.example.test",
    });
    expect(forged.status).toBe(403);
    expect(f.transport.messages).toHaveLength(1);
  });

  it("相对 LEARNER_URL 解析到服务自身 origin", async () => {
    const f = make(new CapturingMailTransport(), { LEARNER_URL: "/learn/" });
    await seedUser(f);
    await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    expect(f.transport.messages[0]!.text).toContain("https://test.local/learn/reset?token=");
    expect(f.transport.messages[0]!.text).not.toContain("evil.example.test");
  });
});
