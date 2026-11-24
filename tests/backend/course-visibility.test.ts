import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { classicDemoPack } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    // 学习端以课程内容存储开关（CQ_SEALED 或 CQ_CONTENT）决定是否列出已发布课程；测试走 D1 pack_json 回退。
    CQ_CONTENT: new MemoryR2().asR2(),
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
    instance_name: "班级可见性测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

async function upload(f: ReturnType<typeof fixture>, admin: string): Promise<{ id: string }> {
  const response = await f.call("/api/v1/admin/courses", { pack: classicDemoPack() }, admin);
  expect(response.status).toBe(201);
  return (await json<{ course: { id: string } }>(response)).course;
}

async function issue(
  f: ReturnType<typeof fixture>, admin: string, csv: string, role: "student" | "teacher" = "student",
): Promise<string> {
  const response = await f.call("/api/v1/admin/accounts/batch", { csv, ...(role === "teacher" ? { role } : {}) }, admin);
  expect(response.status).toBe(201);
  return (await json<{ download_url: string }>(response)).download_url;
}

async function readyCookie(
  f: ReturnType<typeof fixture>, username: string, password: string,
): Promise<string> {
  const login = await f.call("/api/v1/auth/login", { identifier: username, password });
  expect(login.status).toBe(200);
  const initial = login.headers.get("set-cookie")!.split(";")[0]!;
  const changed = await f.call("/api/v1/auth/password", {
    current_password: password, new_password: `${username}-ready-password-123`,
  }, initial);
  expect(changed.status).toBe(200);
  const ready = await f.call("/api/v1/auth/login", { identifier: username, password: `${username}-ready-password-123` });
  expect(ready.status).toBe(200);
  return ready.headers.get("set-cookie")!.split(";")[0]!;
}

describe("课程按班级可见性", () => {
  it("学生目录与课程入口按班级过滤，教师不修改班级范围", async () => {
    const f = fixture();
    const admin = await setup(f);
    const course = await upload(f, admin);
    await issue(f, admin, [
      "username,email,display_name,password,class_name",
      "alice,alice@example.test,Alice,alice-password-123,高一（1）班",
      "bob,bob@example.test,Bob,bob-password-123,高一（2）班",
    ].join("\n"));
    await issue(f, admin, "username,email,display_name,password\nteacher,teacher@example.test,Teacher,teacher-password-123", "teacher");
    const alice = await readyCookie(f, "alice", "alice-password-123");
    const bob = await readyCookie(f, "bob", "bob-password-123");
    const teacher = await readyCookie(f, "teacher", "teacher-password-123");

    const restricted = await f.call(`/api/v1/admin/courses/${course.id}`, { visible_classes: ["高一（1）班"] }, admin, "PATCH");
    expect(restricted.status).toBe(200);
    expect((await json<{ course: { visible_classes: string[] | null } }>(restricted)).course.visible_classes)
      .toEqual(["高一（1）班"]);

    const aliceList = await json<{ courses: { id: string }[] }>(await f.call("/api/v1/courses", undefined, alice));
    expect(aliceList.courses.map((item) => item.id)).toEqual([course.id]);
    const bobList = await json<{ courses: { id: string }[] }>(await f.call("/api/v1/courses", undefined, bob));
    expect(bobList.courses).toEqual([]);
    expect((await f.call(`/api/v1/courses/${course.id}`, undefined, alice)).status).toBe(200);
    expect((await f.call(`/api/v1/courses/${course.id}`, undefined, bob)).status).toBe(404);
    expect((await f.call(`/api/v1/courses/${course.id}/pack`, undefined, bob)).status).toBe(404);

    const classes = await json<{ classes: string[] }>(await f.call("/api/v1/admin/classes", undefined, admin));
    expect(classes.classes).toEqual(["高一（1）班", "高一（2）班"]);
    expect((await f.call("/api/v1/admin/classes", undefined, teacher)).status).toBe(403);
    expect((await f.call(`/api/v1/admin/courses/${course.id}`, {
      visible_classes: ["高一（2）班"],
    }, teacher, "PATCH")).status).toBe(403);
    expect((await f.call(`/api/v1/admin/courses/${course.id}`, { enabled: false }, teacher, "PATCH")).status).toBe(403);
    expect((await f.call(`/api/v1/admin/courses/${course.id}`, { enabled: false }, admin, "PATCH")).status).toBe(200);
    expect((await f.call(`/api/v1/admin/courses/${course.id}`, { enabled: true }, admin, "PATCH")).status).toBe(200);

    const open = await f.call(`/api/v1/admin/courses/${course.id}`, { visible_classes: null }, admin, "PATCH");
    expect(open.status).toBe(200);
    expect((await json<{ course: { visible_classes: string[] | null } }>(open)).course.visible_classes).toBeNull();
    expect((await json<{ courses: { id: string }[] }>(await f.call("/api/v1/courses", undefined, bob))).courses).toHaveLength(1);

    const hidden = await f.call(`/api/v1/admin/courses/${course.id}`, { visible_classes: [] }, admin, "PATCH");
    expect(hidden.status).toBe(200);
    expect((await json<{ courses: unknown[] }>(await f.call("/api/v1/courses", undefined, alice))).courses).toEqual([]);
    expect((await json<{ courses: unknown[] }>(await f.call("/api/v1/courses", undefined, bob))).courses).toEqual([]);
    expect((await f.call(`/api/v1/courses/${course.id}`, undefined, alice)).status).toBe(404);
  });

  it("未设置班级的学生只能看到全部班级可见的课程", async () => {
    const f = fixture();
    const admin = await setup(f);
    const course = await upload(f, admin);
    await issue(f, admin, "username,email,display_name,password,class_name\ncarol,carol@example.test,Carol,carol-password-123,");
    const carol = await readyCookie(f, "carol", "carol-password-123");

    expect((await json<{ courses: { id: string }[] }>(await f.call("/api/v1/courses", undefined, carol))).courses)
      .toHaveLength(1);
    expect((await f.call(`/api/v1/admin/courses/${course.id}`, { visible_classes: ["高一（1）班"] }, admin, "PATCH")).status).toBe(200);
    expect((await json<{ courses: unknown[] }>(await f.call("/api/v1/courses", undefined, carol))).courses).toEqual([]);
    expect((await f.call(`/api/v1/courses/${course.id}`, undefined, carol)).status).toBe(404);
  });
});
