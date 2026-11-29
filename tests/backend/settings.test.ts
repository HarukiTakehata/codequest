import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/db";
import { envLocks, resolveMailer } from "../../src/lib/config";
import { readSettings } from "../../src/lib/settings";
import type { Env } from "../../src/types";
import {
  CapturingMailTransport, fixture as baseFixture, login, seedUser,
} from "./password-reset-fixture";
import { SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });
function fixture(overrides: Partial<Env> = {}, transport?: CapturingMailTransport) {
  const value = baseFixture(overrides, transport);
  dbs.push(value.db);
  return value;
}
async function setup(f: ReturnType<typeof fixture>, email: string | null = "admin@example.test") {
  const response = await f.call("/api/v1/setup", {
    instance_name: "设置测试实例",
    admin: { username: "admin", password: "admin-password-123", ...(email ? { email } : {}) },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}
const callSettings = (f: ReturnType<typeof fixture>, cookie?: string, body?: unknown, method = "GET") =>
  f.call("/api/v1/admin/settings", body, { cookie, method });

describe("Y · 维护环境设置", () => {
  it("0005 迁移创建 key/value/updated_at/updated_by，读取兼容 setup 实例名与默认值", async () => {
    const f = fixture();
    const cookie = await setup(f);
    const response = await callSettings(f, cookie);
    expect(response.status).toBe(200);
    const body = await response.json() as { settings: Record<string, unknown>; envNames: string[] };
    expect(body.settings).toMatchObject({
      instance_name: "设置测试实例", registration_enabled: false, maintenance_mode: false,
      download_link_ttl_hours: 24, editor_url: "/editor/", learner_url: "", smtp_port: 587,
    });
    expect(body.settings).not.toHaveProperty("smtp_password");
    expect(body.envNames).toContain("SMTP_PASS");
    const columns = f.db.sqlite.prepare("PRAGMA table_info(settings)").all().map((row) => row.name);
    expect(columns).toEqual(["key", "value", "updated_at", "updated_by"]);
    expect(await readSettings(createDatabase(f.db.asD1()))).toHaveProperty("smtp_password", "");
  });

  it("GET/PUT/test-mail 仅管理员可用，未登录 401、教师/学生 403", async () => {
    const f = fixture({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test" }, new CapturingMailTransport());
    const admin = await setup(f);
    expect((await callSettings(f)).status).toBe(401);
    for (const role of ["teacher", "student"] as const) {
      const user = await seedUser(f, `${role}@example.test`);
      f.db.sqlite.prepare("UPDATE users SET role = ?, must_change_password = 0 WHERE id = ?").run(role, user.id);
      const cookie = await login(f, user);
      expect((await callSettings(f, cookie)).status).toBe(403);
      expect((await callSettings(f, cookie, { instance_name: "越权" }, "PUT")).status).toBe(403);
      expect((await f.call("/api/v1/admin/settings/test-mail", {}, { cookie })).status).toBe(403);
    }
    expect((await callSettings(f, admin)).status).toBe(200);
  });

  it("env 逐字段优先并锁定，设置 API 不返回 env 值，写入锁定字段被忽略", async () => {
    const f = fixture({
      INSTANCE_NAME: "环境实例", EDITOR_URL: "https://editor.example.test", LEARNER_URL: "https://learn.example.test",
      DOWNLOAD_LINK_TTL_HOURS: "72", SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_SECURE: "tls",
      SMTP_USER: "env-user", SMTP_PASS: "env-secret", SMTP_FROM: "noreply@example.test",
    });
    const cookie = await setup(f);
    const response = await callSettings(f, cookie);
    const text = await response.text();
    const body = JSON.parse(text) as { settings: Record<string, unknown>; locks: Record<string, string | null> };
    expect(body.settings.instance_name).toBe("设置测试实例");
    expect(body.settings.smtp_host).toBe("");
    expect(body.locks).toMatchObject({
      instance_name: "INSTANCE_NAME", editor_url: "EDITOR_URL", smtp_host: "SMTP_HOST", smtp_password: "SMTP_PASS",
    });
    for (const secret of ["环境实例", "smtp.example.test", "env-user", "env-secret", "https://editor.example.test"]) {
      expect(text).not.toContain(secret);
    }
    expect(resolveMailer(f.env, await readSettings(createDatabase(f.db.asD1())))).toMatchObject({
      host: "smtp.example.test", port: 465, secure: "tls", user: "env-user", password: "env-secret",
    });
    expect(envLocks(f.env).maintenance_mode).toBeNull();
    expect(await (await f.call("/api/v1/admin/config", undefined, { cookie })).json()).toMatchObject({
      instance_name: "环境实例", editor_url: "https://editor.example.test", download_link_ttl_hours: 72,
    });
    await callSettings(f, cookie, { instance_name: "不应写入", smtp_host: "other.example.test", editor_url: "/other/" }, "PUT");
    const stored = await readSettings(createDatabase(f.db.asD1()));
    expect(stored.instance_name).toBe("设置测试实例");
    expect(stored.smtp_host).toBe("");
    expect(stored.editor_url).toBe("/editor/");
  });

  it("保存设置、密钥只存不读、审计仅含字段名，空密码保持原值", async () => {
    const f = fixture({ LEARNER_URL: undefined });
    const cookie = await setup(f);
    const secret = "smtp-secret-with spaces ";
    const patch = {
      instance_name: "新实例名", registration_enabled: true, maintenance_mode: true,
      download_link_ttl_hours: 48, editor_url: "https://editor.example.test", learner_url: "/learn/",
      smtp_host: "smtp.example.test", smtp_port: 465, smtp_secure: "tls", smtp_user: "smtp-user",
      smtp_password: secret, smtp_from: "CodeQuest <noreply@example.test>",
    };
    const saved = await callSettings(f, cookie, patch, "PUT");
    expect(saved.status).toBe(200);
    const savedText = await saved.text();
    const body = JSON.parse(savedText) as { settings: Record<string, unknown>; secrets: { smtpPasswordSet: boolean } };
    expect(body.settings).toMatchObject({ instance_name: "新实例名", download_link_ttl_hours: 48, smtp_host: "smtp.example.test" });
    expect(body.secrets.smtpPasswordSet).toBe(true);
    expect(body.settings).not.toHaveProperty("smtp_password");
    expect(savedText).not.toContain(secret);
    expect((await readSettings(createDatabase(f.db.asD1()))).smtp_password).toBe(secret);
    const event = f.db.sqlite.prepare("SELECT metadata_json FROM admin_audit_events WHERE action = 'settings_updated'").get();
    expect(JSON.parse(String(event?.metadata_json))).toEqual({ fields: Object.keys(patch) });
    expect(String(event?.metadata_json)).not.toContain(secret);
    expect(JSON.stringify(event)).not.toContain("smtp.example.test");
    await callSettings(f, cookie, { smtp_password: "" }, "PUT");
    expect((await readSettings(createDatabase(f.db.asD1()))).smtp_password).toBe(secret);
    const reread = await callSettings(f, cookie);
    expect(await reread.text()).not.toContain(secret);
  });

  it("非法值返回 400，未知字段、URL、端口、TTL、发件人和密钥长度均受约束", async () => {
    const f = fixture();
    const cookie = await setup(f);
    for (const patch of [
      { unknown: true }, { download_link_ttl_hours: 0 }, { download_link_ttl_hours: 1.5 },
      { smtp_port: 25 }, { smtp_port: 65536 }, { editor_url: "javascript:alert(1)" },
      { learner_url: "//evil.example.test" }, { smtp_from: "not-an-email" },
      { instance_name: "x".repeat(121) }, { smtp_password: "x".repeat(301) },
      { smtp_password: "bad\0secret" }, { registration_enabled: "true" },
    ]) {
      const response = await callSettings(f, cookie, patch, "PUT");
      expect(response.status, JSON.stringify(patch)).toBe(400);
      expect((await response.json() as { error: { code: string } }).error.code).toBe("INVALID_ARGUMENT");
    }
  });

  it("test-mail 使用当前管理员邮箱与 fake transport，未配置和失败均返回脱敏错误码", async () => {
    const mail = new CapturingMailTransport();
    const f = fixture({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test" }, mail);
    const cookie = await setup(f);
    const sent = await f.call("/api/v1/admin/settings/test-mail", {}, { cookie });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ ok: true });
    expect(mail.messages).toHaveLength(1);
    expect(mail.messages[0]).toMatchObject({ to: "admin@example.test", subject: expect.stringContaining("测试邮件") });
    expect(JSON.stringify(mail.messages[0])).not.toContain("smtp-secret");

    const missing = fixture(undefined, new CapturingMailTransport());
    const missingCookie = await setup(missing);
    const missingResponse = await missing.call("/api/v1/admin/settings/test-mail", {}, { cookie: missingCookie });
    expect(missingResponse.status).toBe(400);
    expect(await missingResponse.json()).toMatchObject({ error: { code: "SMTP_CONFIGURATION" } });

    const failed = fixture(
      { SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test" },
      new CapturingMailTransport(new Error("env-secret must not leak")),
    );
    const failedCookie = await setup(failed);
    const failedResponse = await failed.call("/api/v1/admin/settings/test-mail", {}, { cookie: failedCookie });
    expect(failedResponse.status).toBe(502);
    const failedText = await failedResponse.text();
    expect(failedText).toContain("SMTP_CONNECTION");
    expect(failedText).not.toContain("env-secret");
  });

  it("注册开关与下载 TTL 读取 D1 设置并实际生效", async () => {
    const f = fixture({ LEARNER_URL: undefined });
    const cookie = await setup(f);
    expect((await callSettings(f, cookie, { registration_enabled: true, download_link_ttl_hours: 2 }, "PUT")).status).toBe(200);
    expect(await (await f.call("/api/v1/auth/status")).json()).toMatchObject({ registration_enabled: true });
    expect((await f.call("/api/v1/auth/register", {
      username: "registered", password: "registration-password-123",
    })).status).toBe(201);
    const batch = await f.call("/api/v1/admin/accounts/batch", {
      csv: "username,email,display_name\nlearner,learner@example.test,Learner\n",
    }, { cookie });
    expect(batch.status).toBe(201);
    const issued = await batch.json() as { batch: { created_at: string; expires_at: string } };
    expect(Math.abs(Date.parse(issued.batch.expires_at) - Date.parse(issued.batch.created_at) - 2 * 60 * 60 * 1000)).toBeLessThan(1000);
    expect(await (await f.call("/api/v1/admin/config", undefined, { cookie })).json())
      .toMatchObject({ download_link_ttl_hours: 2, learner_url: null });
  });

  it("REGISTRATION_ENABLED=false 即使 D1 打开也保持锁定并拒绝注册", async () => {
    const f = fixture({ REGISTRATION_ENABLED: "false" });
    const cookie = await setup(f);
    await callSettings(f, cookie, { registration_enabled: true }, "PUT");
    expect(envLocks(f.env).registration_enabled).toBe("REGISTRATION_ENABLED");
    expect(await (await f.call("/api/v1/auth/status")).json()).toMatchObject({ registration_enabled: false });
    expect((await f.call("/api/v1/auth/register", {
      username: "registered", password: "registration-password-123",
    })).status).toBe(403);
  });

  it("忘记密码使用 D1 SMTP 兜底与 D1 学员端链接", async () => {
    const mail = new CapturingMailTransport();
    const f = fixture({ LEARNER_URL: undefined }, mail);
    const cookie = await setup(f);
    expect((await callSettings(f, cookie, {
      smtp_host: "smtp.d1.example.test", smtp_from: "noreply@example.test",
      learner_url: "https://d1-learn.example.test",
    }, "PUT")).status).toBe(200);
    expect(resolveMailer(f.env, await readSettings(createDatabase(f.db.asD1()))))
      .toMatchObject({ host: "smtp.d1.example.test", from: "noreply@example.test" });
    const user = await seedUser(f, "recover@example.test");
    const response = await f.call("/api/v1/auth/forgot-password", { email: user.email });
    expect(response.status).toBe(200);
    expect(mail.messages).toHaveLength(1);
    expect(mail.messages[0]?.to).toBe(user.email);
    expect(mail.messages[0]?.text).toContain("https://d1-learn.example.test/reset?token=");
  });

  it("当前管理员没有邮箱时 test-mail 返回可读错误且不调用 transport", async () => {
    const mail = new CapturingMailTransport();
    const f = fixture({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test" }, mail);
    const cookie = await setup(f, null);
    const response = await f.call("/api/v1/admin/settings/test-mail", {}, { cookie });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "ADMIN_EMAIL_REQUIRED" } });
    expect(mail.messages).toHaveLength(0);
  });
});
