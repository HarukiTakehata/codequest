import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { classicDemoPack } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

interface Storage {
  content?: MemoryR2;
  sealed?: MemoryR2;
}

function fixture(storage: Storage = {}) {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    ...(storage.content ? { CQ_CONTENT: storage.content.asR2() } : {}),
    ...(storage.sealed ? { CQ_SEALED: storage.sealed.asR2() } : {}),
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, env, call };
}

async function json<T>(response: Response): Promise<T> {
  return await response.json() as T;
}

async function setup(f: ReturnType<typeof fixture>): Promise<string> {
  const response = await f.call("/api/v1/setup", {
    instance_name: "课程存储绑定测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

async function studentCookie(f: ReturnType<typeof fixture>, admin: string): Promise<string> {
  const issued = await f.call("/api/v1/admin/accounts/batch", {
    csv: "username,email,display_name,password\nstudent,student@example.test,Student,student-password-123",
  }, admin);
  expect(issued.status).toBe(201);
  const login = await f.call("/api/v1/auth/login", { identifier: "student", password: "student-password-123" });
  expect(login.status).toBe(200);
  const initial = login.headers.get("set-cookie")!.split(";")[0]!;
  expect((await f.call("/api/v1/auth/password", {
    current_password: "student-password-123", new_password: "student-ready-password-123",
  }, initial)).status).toBe(200);
  const ready = await f.call("/api/v1/auth/login", {
    identifier: "student", password: "student-ready-password-123",
  });
  expect(ready.status).toBe(200);
  return ready.headers.get("set-cookie")!.split(";")[0]!;
}

async function upload(f: ReturnType<typeof fixture>, admin: string): Promise<{ id: string }> {
  const response = await f.call("/api/v1/admin/courses", { pack: classicDemoPack() }, admin);
  expect(response.status).toBe(201);
  return (await json<{ course: { id: string } }>(response)).course;
}

function row(f: ReturnType<typeof fixture>) {
  return f.db.sqlite.prepare("SELECT * FROM courses").get() as {
    pack_json: string | null; pack_key: string; version: number;
  };
}

async function expectLearnerVisible(f: ReturnType<typeof fixture>, student: string, id: string, version: number) {
  const list = await json<{ courses: { id: string; version: number }[] }>(
    await f.call("/api/v1/courses", undefined, student),
  );
  expect(list.courses).toEqual([expect.objectContaining({ id, version })]);
  const classic = await f.call(`/api/v1/courses/${id}/classic`, undefined, student);
  expect(classic.status, await classic.text()).toBe(200);
}

describe("课程正文存储绑定与学习端可见性", () => {
  it("只配置 CQ_SEALED 时上传成功即可被学习端列出与读取", async () => {
    const sealed = new MemoryR2();
    const f = fixture({ sealed });
    const admin = await setup(f);
    const student = await studentCookie(f, admin);
    const course = await upload(f, admin);

    const stored = row(f);
    expect(stored.pack_json).toBeNull();
    expect(sealed.objects.has(stored.pack_key)).toBe(true);
    await expectLearnerVisible(f, student, course.id, 1);
  });

  it("只配置 CQ_CONTENT 时走 D1 正文回退，学习端仍可列出与读取", async () => {
    const content = new MemoryR2();
    const f = fixture({ content });
    const admin = await setup(f);
    const student = await studentCookie(f, admin);
    const course = await upload(f, admin);

    const stored = row(f);
    expect(stored.pack_json).not.toBeNull();
    expect(content.objects.size).toBe(0);
    await expectLearnerVisible(f, student, course.id, 1);
  });

  it("同时配置 CQ_CONTENT 与 CQ_SEALED 时整包读 CQ_SEALED，学习端仍可见", async () => {
    const content = new MemoryR2();
    const sealed = new MemoryR2();
    const f = fixture({ content, sealed });
    const admin = await setup(f);
    const student = await studentCookie(f, admin);
    const course = await upload(f, admin);

    const stored = row(f);
    expect(stored.pack_json).toBeNull();
    expect(sealed.objects.has(stored.pack_key)).toBe(true);
    expect(content.objects.size).toBe(0);
    await expectLearnerVisible(f, student, course.id, 1);
  });

  it("未配置任何课程内容桶时保持学习端关闭，即使 D1 有本地回退正文", async () => {
    const f = fixture();
    const admin = await setup(f);
    const student = await studentCookie(f, admin);
    const course = await upload(f, admin);
    expect(row(f).pack_json).not.toBeNull();

    const list = await json<{ courses: unknown[] }>(await f.call("/api/v1/courses", undefined, student));
    expect(list.courses).toEqual([]);
    expect((await f.call(`/api/v1/courses/${course.id}/classic`, undefined, student)).status).toBe(404);
  });
});
