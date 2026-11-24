import { expect } from "vitest";
import { createApp } from "../../src/index";
import { newId } from "../../src/lib/ids";
import { hashPassword } from "../../src/lib/password";
import type { MailMessage, MailTransport } from "../../src/lib/mail/transport";
import type { Env, UserRow } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";

export const OLD_PASSWORD = "old-password-123";
export const NEW_PASSWORD = "new-password-123";

export class CapturingMailTransport implements MailTransport {
  readonly messages: MailMessage[] = [];
  constructor(private readonly failure?: unknown) {}
  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
    if (this.failure) throw this.failure;
  }
}

interface CallOptions { cookie?: string; ip?: string | null; origin?: string; method?: string }

export function fixture(overrides: Partial<Env> = {}, transport?: MailTransport) {
  const db = new SqliteD1();
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    LEARNER_URL: "https://learn.example.test", ...overrides,
  } as Env;
  const app = createApp(transport ? { mailTransport: transport } : undefined);
  const call = (path: string, body?: unknown, options: CallOptions = {}) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.origin) headers.Origin = options.origin;
    if (options.ip !== null) headers["CF-Connecting-IP"] = options.ip ?? "203.0.113.10";
    const pending: Promise<unknown>[] = [];
    const response = app.fetch(new Request(`https://test.local${path}`, {
      method: options.method ?? (body === undefined ? "GET" : "POST"), headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, {
      waitUntil(promise: Promise<unknown>) { pending.push(promise); },
      passThroughOnException() {},
    } as unknown as ExecutionContext);
    // 模拟 Workers：响应返回后等待 waitUntil 后台任务完成，测试可稳定断言邮件/审计副作用。
    return Promise.resolve(response).then(async (value) => {
      await Promise.allSettled(pending);
      return value;
    });
  };
  return { db, env, call };
}

export async function seedUser(
  f: ReturnType<typeof fixture>, email = "learner@example.test", status: "active" | "disabled" = "active",
) {
  const id = newId("usr");
  const username = `learner_${id.slice(-8).toLowerCase()}`;
  const now = new Date().toISOString();
  const user: UserRow = {
    id, username, email, display_name: null, class_name: null, role: "student", status,
    password_hash: await hashPassword(OLD_PASSWORD), password_updated_at: now,
    must_change_password: 1, auth_version: 1, last_seen_at: null, created_at: now,
  };
  f.db.sqlite.prepare(`INSERT INTO users
    (id, username, email, display_name, role, status, password_hash, password_updated_at,
     must_change_password, auth_version, last_seen_at, created_at)
    VALUES (?, ?, ?, NULL, 'student', ?, ?, ?, 1, 1, NULL, ?)`)
    .run(user.id, user.username, user.email, user.status, user.password_hash, user.password_updated_at, now);
  return user;
}

export async function login(f: ReturnType<typeof fixture>, user: UserRow) {
  const response = await f.call("/api/v1/auth/login", { identifier: user.email, password: OLD_PASSWORD });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

export function resetToken(message: MailMessage | undefined): string {
  const link = message?.text.split("\n").find((line) => line.startsWith("https://"));
  if (!link) throw new Error("missing reset link");
  return new URL(link).searchParams.get("token")!;
}

export function userRow(f: ReturnType<typeof fixture>, id: string) {
  return f.db.sqlite.prepare(`SELECT id, password_hash, password_updated_at, must_change_password,
    auth_version FROM users WHERE id = ?`).get(id) as {
      id: string; password_hash: string; password_updated_at: string;
      must_change_password: number; auth_version: number;
    };
}
