import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/index";
import { assertRuntimeConfig } from "../../src/lib/config";
import { sha256Hex } from "../../src/lib/crypto";
import { hashPassword, verifyDummyPassword } from "../../src/lib/password";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";

vi.mock("../../src/lib/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/password")>();
  return { ...actual, verifyDummyPassword: vi.fn(actual.verifyDummyPassword) };
});

const dbs: SqliteD1[] = [];
afterEach(() => {
  vi.clearAllMocks();
  for (const db of dbs.splice(0)) db.sqlite.close();
});

const OLD_PASSWORD = "old-password-123";

interface CallOptions {
  cookie?: string;
  ip?: string | null;
  xff?: string;
  origin?: string;
  site?: string;
  url?: string;
  method?: string;
}

function fixture(overrides: Partial<Env> = {}) {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test", ...overrides,
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, options: CallOptions = {}) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.origin) headers.Origin = options.origin;
    if (options.site) headers["Sec-Fetch-Site"] = options.site;
    if (options.ip !== null) headers["CF-Connecting-IP"] = options.ip ?? "203.0.113.20";
    if (options.xff) headers["X-Forwarded-For"] = options.xff;
    const pending: Promise<unknown>[] = [];
    const response = app.fetch(new Request(`${options.url ?? "https://test.local"}${path}`, {
      method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, {
      waitUntil(promise: Promise<unknown>) { pending.push(promise); },
      passThroughOnException() {},
    } as unknown as ExecutionContext);
    return Promise.resolve(response).then(async (value) => {
      await Promise.allSettled(pending);
      return value;
    });
  };
  return { db, env, call };
}

async function seedUser(
  f: ReturnType<typeof fixture>,
  email = "learner@example.test",
  username = "learner",
) {
  const id = `usr_${username}`;
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(OLD_PASSWORD);
  f.db.sqlite.prepare(`INSERT INTO users
    (id, username, email, display_name, role, status, password_hash, password_updated_at,
     must_change_password, auth_version, last_seen_at, created_at)
    VALUES (?, ?, ?, NULL, 'student', 'active', ?, ?, 0, 1, NULL, ?)`)
    .run(id, username, email, passwordHash, now, now);
  return { id, username, email };
}

const login = (f: ReturnType<typeof fixture>, identifier: string, password: string, options: CallOptions = {}) =>
  f.call("/api/v1/auth/login", { identifier, password }, options);

describe("P1-5 会话 Cookie 与同源校验", () => {
  it("HTTPS 且未配置父域时使用 __Host- 前缀并强制 Secure", async () => {
    const f = fixture();
    const user = await seedUser(f);
    const response = await login(f, user.email, OLD_PASSWORD);
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^__Host-codequest_session=/);
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Domain=");
  });

  it("本地 http:// 保留非 Secure 普通 Cookie", async () => {
    const f = fixture();
    const user = await seedUser(f);
    const response = await login(f, user.email, OLD_PASSWORD, { url: "http://localhost:8787" });
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^codequest_session=/);
    expect(setCookie).not.toContain("__Host-");
    expect(setCookie).not.toContain("Secure");
  });

  it("配置 SESSION_COOKIE_DOMAIN 时使用普通名称并带 Domain", async () => {
    const f = fixture({ SESSION_COOKIE_DOMAIN: ".example.test" });
    const user = await seedUser(f);
    const response = await login(f, user.email, OLD_PASSWORD);
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^codequest_session=/);
    expect(setCookie).toContain("Domain=.example.test");
    expect(setCookie).not.toContain("__Host-");
  });

  it("跨源 POST 返回 403，同源与无 Origin 请求通过", async () => {
    const f = fixture();
    const user = await seedUser(f);

    const cross = await login(f, user.email, OLD_PASSWORD, { origin: "https://evil.example.test", ip: null });
    expect(cross.status).toBe(403);
    expect((await cross.json() as { error: { code: string } }).error.code).toBe("CROSS_ORIGIN_REQUEST");

    const crossSite = await login(f, user.email, OLD_PASSWORD, { site: "cross-site", ip: null });
    expect(crossSite.status).toBe(403);

    const sameOrigin = await login(f, user.email, OLD_PASSWORD, { origin: "https://test.local" });
    expect(sameOrigin.status).toBe(200);

    const noOrigin = await login(f, user.email, OLD_PASSWORD);
    expect(noOrigin.status).toBe(200);

    const readOnly = await f.call("/api/v1/auth/status", undefined, {
      method: "GET", origin: "https://evil.example.test",
    });
    expect(readOnly.status).toBe(200);
  });

  it("非生产环境允许 Vite 代理的 loopback 端口差异", async () => {
    const f = fixture();
    const user = await seedUser(f);
    const response = await login(f, user.email, OLD_PASSWORD, {
      url: "http://localhost:8787",
      origin: "http://localhost:5174",
    });
    expect(response.status).toBe(200);
  });

  it("需登录的管理写接口同样拒绝跨源 POST", async () => {
    const f = fixture();
    const setup = await f.call("/api/v1/setup", {
      instance_name: "同源校验实例",
      admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
    });
    expect(setup.status).toBe(201);
    const cookie = setup.headers.get("set-cookie")!.split(";")[0]!;
    const body = { csv: "alice,alice@example.test,Alice,alice-password-123" };
    const cross = await f.call("/api/v1/admin/accounts/batch/preview", body, {
      cookie, origin: "https://evil.example.test",
    });
    expect(cross.status).toBe(403);
    const same = await f.call("/api/v1/admin/accounts/batch/preview", body, {
      cookie, origin: "https://test.local",
    });
    expect(same.status).toBe(200);
  });
});

describe("P1-3 登录按 IP 限速与成功清理", () => {
  const ip = "198.51.100.77";

  async function seedFailures(f: ReturnType<typeof fixture>, count: number) {
    const ipHash = await sha256Hex(`${ip}test-pepper`);
    const insert = f.db.sqlite.prepare(`INSERT INTO user_auth_events
      (user_id, identifier, event_type, ip_hash, user_agent, created_at)
      VALUES (NULL, ?, 'login_failed', ?, NULL, ?)`);
    const now = new Date().toISOString();
    for (let index = 0; index < count; index++) insert.run(`victim-${index}`, ipHash, now);
  }

  it("同一 IP 跨多个账号失败达到阈值后返回 429，不同 IP 不受影响", async () => {
    const f = fixture();
    await seedFailures(f, 50);
    const blocked = await login(f, "another@example.test", "wrong-password-123", { ip });
    expect(blocked.status).toBe(429);
    expect((await blocked.json() as { error: { code: string } }).error.code).toBe("RATE_LIMITED");

    const otherIp = await login(f, "another@example.test", "wrong-password-123", { ip: "198.51.100.78" });
    expect(otherIp.status).toBe(401);
  });

  it("审计只信任 CF-Connecting-IP，忽略可伪造的 X-Forwarded-For", async () => {
    const f = fixture();
    const response = await login(f, "missing@example.test", "wrong-password-123", {
      ip: null, xff: "203.0.113.99",
    });
    expect(response.status).toBe(401);
    expect(f.db.sqlite.prepare("SELECT ip_hash FROM user_auth_events WHERE event_type = 'login_failed'").get())
      .toEqual({ ip_hash: null });
  });

  it("成功登录清除该用户失败计数，后续正常登录不被上一轮失败误锁", async () => {
    const f = fixture();
    const user = await seedUser(f);
    for (let index = 0; index < 4; index++) {
      expect((await login(f, user.email, "wrong-password-123", { ip })).status).toBe(401);
    }
    expect((await login(f, user.email, OLD_PASSWORD, { ip })).status).toBe(200);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_auth_events WHERE event_type = 'login_failed'").get()?.n)
      .toBe(0);

    for (let index = 0; index < 4; index++) {
      expect((await login(f, user.email, "wrong-password-123", { ip })).status).toBe(401);
    }
    expect((await login(f, user.email, OLD_PASSWORD, { ip })).status).toBe(200);
  });
});

describe("P1-4 用户枚举时间侧信道", () => {
  it("用户不存在时执行固定参数 dummy PBKDF2，存在时执行真实校验", async () => {
    const f = fixture();
    await seedUser(f);
    const dummy = vi.mocked(verifyDummyPassword);
    dummy.mockClear();

    const missing = await login(f, "missing@example.test", "wrong-password-123");
    expect(missing.status).toBe(401);
    expect(dummy).toHaveBeenCalledTimes(1);
    expect(dummy).toHaveBeenCalledWith("wrong-password-123");
    const missingBody = await missing.text();
    expect(missingBody).not.toContain("pbkdf2");
    expect(missingBody).not.toContain("$");

    dummy.mockClear();
    const existing = await login(f, "learner@example.test", "wrong-password-123");
    expect(existing.status).toBe(401);
    expect(dummy).not.toHaveBeenCalled();
    const existingBody = await existing.text();
    expect(JSON.parse(existingBody).error.code).toBe(JSON.parse(missingBody).error.code);
    expect(JSON.parse(existingBody).error.message).toBe(JSON.parse(missingBody).error.message);
  });
});

describe("P1-6 生产 TOKEN_PEPPER fail-fast", () => {
  it("生产环境缺失、过短或占位符失败，测试/开发环境通过", () => {
    const base = {} as Env;
    expect(() => assertRuntimeConfig({ ...base, ENVIRONMENT: "production", TOKEN_PEPPER: "" })).toThrow(/TOKEN_PEPPER/);
    expect(() => assertRuntimeConfig({ ...base, ENVIRONMENT: "production", TOKEN_PEPPER: "short" })).toThrow(/TOKEN_PEPPER/);
    expect(() => assertRuntimeConfig({
      ...base, ENVIRONMENT: "production", TOKEN_PEPPER: "replace-with-a-long-random-secret",
    })).toThrow(/TOKEN_PEPPER/);
    expect(() => assertRuntimeConfig({
      ...base, ENVIRONMENT: "production", TOKEN_PEPPER: "x".repeat(32),
    })).not.toThrow();
    expect(() => assertRuntimeConfig({ ...base, ENVIRONMENT: "test", TOKEN_PEPPER: "short" })).not.toThrow();
    expect(() => assertRuntimeConfig({ ...base, TOKEN_PEPPER: "short" })).not.toThrow();
  });

  it("生产环境弱 pepper 的认证请求 fail closed 返回 500", async () => {
    const f = fixture({ ENVIRONMENT: "production", TOKEN_PEPPER: "short" });
    const response = await login(f, "learner@example.test", "wrong-password-123");
    expect(response.status).toBe(500);
    expect((await response.json() as { error: { code: string } }).error.code).toBe("INTERNAL");
  });
});
