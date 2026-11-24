import { afterEach, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

it("另一位管理员仍可重置该管理员的临时密码，本人改密后互不干扰", async () => {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = { DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test", REGISTRATION_ENABLED: "false" } as Env;
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    createApp().fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  const setup = await call("/api/v1/setup", {
    instance_name: "双管理员实例",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(setup.status).toBe(201);
  const admin = setup.headers.get("set-cookie")!.split(";")[0]!;
  const id = String(db.sqlite.prepare("SELECT id FROM users WHERE username = 'admin'").get()?.id);
  const batch = await call("/api/v1/admin/accounts/batch", {
    csv: "second-admin,second@example.test,Second,teacher-password-123", role: "teacher",
  }, admin);
  expect(batch.status).toBe(201);
  const list = await call("/api/v1/admin/accounts?role=teacher", undefined, admin);
  const second = ((await list.json() as { accounts: Array<{ id: string }> }).accounts)[0]!;
  expect((await call(`/api/v1/admin/accounts/${second.id}`, { role: "admin" }, admin, "PATCH")).status).toBe(200);
  const secondLogin = await call("/api/v1/auth/login", { identifier: "second@example.test", password: "teacher-password-123" });
  expect(secondLogin.status).toBe(200);
  const secondTempCookie = secondLogin.headers.get("set-cookie")!.split(";")[0]!;
  expect((await call("/api/v1/auth/password", {
    current_password: "teacher-password-123", new_password: "second-admin-password-123",
  }, secondTempCookie)).status).toBe(200);
  const secondReady = await call("/api/v1/auth/login", { identifier: "second@example.test", password: "second-admin-password-123" });
  expect(secondReady.status).toBe(200);
  const secondCookie = secondReady.headers.get("set-cookie")!.split(";")[0]!;
  const reset = await call(`/api/v1/admin/accounts/${id}/password-reset`, undefined, secondCookie, "POST");
  expect(reset.status).toBe(200);
  const temporary = (await reset.json() as { temporary_password: string }).temporary_password;
  const tempLogin = await call("/api/v1/auth/login", { identifier: "admin", password: temporary });
  expect(tempLogin.status).toBe(200);
  const tempCookie = tempLogin.headers.get("set-cookie")!.split(";")[0]!;
  const changed = await call("/api/v1/auth/password", {
    current_password: temporary, new_password: "admin-rotated-password-123",
  }, tempCookie);
  expect(changed.status).toBe(200);
  expect(db.sqlite.prepare("SELECT must_change_password FROM users WHERE id = ?").get(id)).toMatchObject({ must_change_password: 0 });
  expect((await call("/api/v1/auth/login", { identifier: "second@example.test", password: "second-admin-password-123" })).status).toBe(200);
  expect((await call("/api/v1/auth/login", { identifier: "admin", password: "admin-rotated-password-123" })).status).toBe(200);
});
