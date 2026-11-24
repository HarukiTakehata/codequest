import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import { hashPassword } from "../../src/lib/password";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    REGISTRATION_ENABLED: "false",
  } as Env;
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    createApp().fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, call };
}

async function setup(f: ReturnType<typeof fixture>) {
  const response = await f.call("/api/v1/setup", {
    instance_name: "单管理员实例",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

const adminRow = (f: ReturnType<typeof fixture>) => f.db.sqlite.prepare(
  "SELECT id, password_hash, password_updated_at, must_change_password, auth_version, status FROM users WHERE role = 'admin'",
).get() as { id: string; password_hash: string; password_updated_at: string | null; must_change_password: number; auth_version: number; status: string };

const authEvents = (f: ReturnType<typeof fixture>) => f.db.sqlite.prepare(
  "SELECT event_type, user_id, identifier FROM user_auth_events ORDER BY id",
).all() as Array<{ event_type: string; user_id: string; identifier: string }>;

const change = (f: ReturnType<typeof fixture>, cookie: string, current: string, next: string) =>
  f.call("/api/v1/auth/password", { current_password: current, new_password: next }, cookie);

describe("单管理员自助改密闭环", () => {
  it("唯一管理员可通过个人资料接口自助改密：旧密码失效、会话失效、审计与版本递增", async () => {
    const f = fixture();
    const cookie = await setup(f);
    expect(Number(f.db.sqlite.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin'").get()?.n)).toBe(1);
    const before = adminRow(f);

    expect((await change(f, cookie, "wrong-password-123", "admin-ready-password-123")).status).toBe(401);
    expect((await change(f, cookie, "admin-password-123", "admin-password-123")).status).toBe(400);
    expect((await change(f, cookie, "admin-password-123", "short")).status).toBe(400);
    const missingConfirm = await f.call("/api/v1/auth/password", { current_password: "admin-password-123" }, cookie);
    expect(missingConfirm.status).toBe(400);
    expect((await change(f, cookie, "admin-password-123", "admin-ready-password-123")).status).toBe(200);

    const after = adminRow(f);
    expect(after.auth_version).toBe(before.auth_version + 1);
    expect(after.password_hash).not.toBe(before.password_hash);
    expect(after.password_updated_at).not.toBe(before.password_updated_at);
    expect(after.must_change_password).toBe(0);
    expect(await hashPassword("admin-ready-password-123")).not.toBe(after.password_hash);
    expect((await f.call("/api/v1/auth/me", undefined, cookie)).status).toBe(401);
    expect((await f.call("/api/v1/auth/login", { identifier: "admin", password: "admin-password-123" })).status).toBe(401);
    const relogin = await f.call("/api/v1/auth/login", { identifier: "admin@example.test", password: "admin-ready-password-123" });
    expect(relogin.status).toBe(200);
    expect(adminRow(f).auth_version).toBe(after.auth_version);

    const events = authEvents(f).filter((event) => event.event_type === "password_changed");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ user_id: before.id, identifier: "admin" });
    expect(JSON.stringify(authEvents(f))).not.toContain("admin-ready-password-123");

    const reloginCookie = relogin.headers.get("set-cookie")!.split(";")[0]!;
    const selfReset = await f.call(`/api/v1/admin/accounts/${before.id}/password-reset`, undefined, reloginCookie, "POST");
    expect(selfReset.status).toBe(403);
    const body = await selfReset.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("CANNOT_RESET_OWN_PASSWORD");
    expect(body.error.message).toContain("修改我的密码");
  });

  it("唯一管理员临时密码会话只能改密，改密后重新登录且最后一个管理员保护保留", async () => {
    const f = fixture();
    await setup(f);
    const admin = adminRow(f);
    f.db.sqlite.prepare(`UPDATE users SET password_hash = ?, must_change_password = 1, auth_version = auth_version + 1 WHERE id = ?`)
      .run(await hashPassword("temp-admin-password-123"), admin.id);
    const login = await f.call("/api/v1/auth/login", { identifier: "admin", password: "temp-admin-password-123" });
    expect(login.status).toBe(200);
    const loginBody = await login.json() as { must_change_password: boolean };
    expect(loginBody.must_change_password).toBe(true);
    const tempCookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await f.call("/api/v1/me", undefined, tempCookie)).status).toBe(200);
    const blocked = await f.call("/api/v1/admin/overview", undefined, tempCookie);
    expect(blocked.status).toBe(403);
    expect((await blocked.json() as { error: { code: string } }).error.code).toBe("PASSWORD_CHANGE_REQUIRED");

    expect((await change(f, tempCookie, "temp-admin-password-123", "ready-admin-password-123")).status).toBe(200);
    expect((await f.call("/api/v1/auth/me", undefined, tempCookie)).status).toBe(401);
    expect((await f.call("/api/v1/auth/login", { identifier: "admin", password: "temp-admin-password-123" })).status).toBe(401);
    const relogin = await f.call("/api/v1/auth/login", { identifier: "admin", password: "ready-admin-password-123" });
    expect(relogin.status).toBe(200);
    expect(await relogin.json()).toMatchObject({ must_change_password: false });
    expect(adminRow(f).auth_version).toBe(admin.auth_version + 2);
    expect(authEvents(f).filter((event) => event.event_type === "password_changed")).toHaveLength(1);

    const cookie = relogin.headers.get("set-cookie")!.split(";")[0]!;
    const demotion = await f.call(`/api/v1/admin/accounts/${admin.id}`, { role: "teacher" }, cookie, "PATCH");
    expect(demotion.status).toBe(409);
    expect((await demotion.json() as { error: { code: string } }).error.code).toBe("LAST_ACTIVE_ADMIN");
    const disable = await f.call(`/api/v1/admin/accounts/${admin.id}`, { status: "disabled" }, cookie, "PATCH");
    expect(disable.status).toBe(409);
  });
});
