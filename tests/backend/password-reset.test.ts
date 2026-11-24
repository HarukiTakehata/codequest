import { afterEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/lib/crypto";
import {
  CapturingMailTransport, fixture, login, NEW_PASSWORD, OLD_PASSWORD, resetToken, seedUser, userRow,
} from "./password-reset-fixture";
import type { SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });
const make = (transport = new CapturingMailTransport()) => {
  const f = fixture({}, transport);
  dbs.push(f.db);
  return { ...f, transport };
};

describe("忘记密码与重置密码", () => {
  it("存在/不存在邮箱均返回相同 200，只给活跃账号发送含哈希 token 的邮件", async () => {
    const f = make();
    await seedUser(f);
    const existing = await f.call("/api/v1/auth/forgot-password", { email: " LEARNER@Example.Test " });
    const missing = await f.call("/api/v1/auth/forgot-password", { email: "missing@example.test" });
    expect(existing.status).toBe(200);
    expect(missing.status).toBe(200);
    expect(await existing.json()).toEqual(await missing.json());
    expect(f.transport.messages).toHaveLength(1);
    expect(f.transport.messages[0]).toMatchObject({ to: "learner@example.test" });
    expect(f.transport.messages[0]!.text).toContain("30 分钟");
    expect(f.transport.messages[0]!.text).toContain("ignore this email");
    const token = resetToken(f.transport.messages[0]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(f.transport.messages[0]!.text).toContain(`https://learn.example.test/reset?token=${token}`);
    const row = f.db.sqlite.prepare("SELECT * FROM password_resets").get() as Record<string, string>;
    expect(row.token_hash).toBe(await sha256Hex(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(Date.parse(row.expires_at) - Date.parse(row.created_at)).toBe(30 * 60 * 1000);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_auth_events WHERE event_type = 'password_reset_requested'").get()?.n)
      .toBe(2);
  });

  it("伪造与过期 token 统一返回 INVALID_RESET_TOKEN", async () => {
    const f = make();
    await seedUser(f);
    await f.call("/api/v1/auth/forgot-password", { email: "learner@example.test" });
    const forged = await f.call("/api/v1/auth/reset-password", { token: "forged-token", new_password: NEW_PASSWORD });
    expect(forged.status).toBe(400);
    const forgedBody = await forged.json() as { error: { code: string; message: string } };
    expect(forgedBody.error.code).toBe("INVALID_RESET_TOKEN");
    f.db.sqlite.prepare("UPDATE password_resets SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    const expired = await f.call("/api/v1/auth/reset-password", {
      token: resetToken(f.transport.messages[0]), new_password: NEW_PASSWORD,
    });
    expect(expired.status).toBe(400);
    const expiredBody = await expired.json() as { error: { code: string; message: string } };
    expect(expiredBody.error.code).toBe(forgedBody.error.code);
    expect(expiredBody.error.message).toBe(forgedBody.error.message);
  });

  it("弱密码和新旧密码相同均被拒绝，token 保持未使用", async () => {
    const f = make();
    const user = await seedUser(f);
    await f.call("/api/v1/auth/forgot-password", { email: user.email });
    const token = resetToken(f.transport.messages[0]);
    const weak = await f.call("/api/v1/auth/reset-password", { token, new_password: "short" });
    const same = await f.call("/api/v1/auth/reset-password", { token, new_password: OLD_PASSWORD });
    expect(weak.status).toBe(400);
    expect(same.status).toBe(400);
    expect((await weak.json() as { error: { code: string } }).error.code).toBe("INVALID_ARGUMENT");
    expect(userRow(f, user.id).auth_version).toBe(1);
    expect(f.db.sqlite.prepare("SELECT used_at FROM password_resets").get()?.used_at).toBeNull();
  });

  it("成功后改密、撤销全部会话、写审计；旧密码失败且 token 不能复用", async () => {
    const f = make();
    const user = await seedUser(f);
    const firstSession = await login(f, user);
    const secondSession = await login(f, user);
    await f.call("/api/v1/auth/forgot-password", { email: user.email });
    const token = resetToken(f.transport.messages[0]);
    const before = userRow(f, user.id);
    const reset = await f.call("/api/v1/auth/reset-password", { token, new_password: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ ok: true });
    const after = userRow(f, user.id);
    expect(after.auth_version).toBe(before.auth_version + 1);
    expect(after.password_hash).not.toBe(before.password_hash);
    expect(after.password_updated_at).not.toBe(before.password_updated_at);
    expect(after.must_change_password).toBe(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_sessions WHERE revoked_at IS NOT NULL").get()?.n).toBe(2);
    expect((await f.call("/api/v1/auth/me", undefined, { cookie: firstSession })).status).toBe(401);
    expect((await f.call("/api/v1/auth/me", undefined, { cookie: secondSession })).status).toBe(401);
    expect((await f.call("/api/v1/auth/login", { identifier: user.email, password: OLD_PASSWORD })).status).toBe(401);
    expect((await f.call("/api/v1/auth/login", { identifier: user.email, password: NEW_PASSWORD })).status).toBe(200);
    expect((await f.call("/api/v1/auth/reset-password", { token, new_password: "another-password-123" })).status).toBe(400);
    const events = f.db.sqlite.prepare("SELECT event_type FROM user_auth_events WHERE event_type = 'password_reset'").all();
    expect(events).toHaveLength(1);
  });
});
