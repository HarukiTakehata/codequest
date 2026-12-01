import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { classicDemoPack, classicJson, putClassicJson } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test", REGISTRATION_ENABLED: "false",
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, call };
}

async function setup(f: ReturnType<typeof fixture>) {
  const response = await f.call("/api/v1/setup", {
    instance_name: "编辑器 classic 测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

interface EditorCourse {
  id: string; slug: string; title: string; version: string; status: string; kind?: string;
}

describe("编辑器重新打开已发布 classic 课程", () => {
  it("课程列表标记 kind/version，详情返回过滤 sealed 后的整包文件", async () => {
    const f = fixture();
    const admin = await setup(f);
    const pack = classicDemoPack();
    const uploaded = await f.call("/api/v1/admin/courses", { pack }, admin);
    expect(uploaded.status).toBe(201);

    const list = await f.call("/api/v1/editor/courses", undefined, admin);
    expect(list.status).toBe(200);
    const listed = (await list.json() as { courses: EditorCourse[] }).courses
      .find((course) => course.slug === "classic-demo");
    expect(listed).toMatchObject({ id: "classic-demo", kind: "classic", status: "published", version: "1" });

    const detail = await f.call("/api/v1/editor/courses/classic-demo", undefined, admin);
    expect(detail.status).toBe(200);
    const body = await detail.json() as {
      course: EditorCourse; project: unknown; contentFiles: Record<string, string>;
    };
    expect(body.course).toMatchObject({ kind: "classic", status: "published", version: "1" });
    expect(body.project).toBeNull();
    expect(body.contentFiles["classic/course.json"]).toBe(pack["classic/course.json"]);
    expect(body.contentFiles["classic/levels/l01_hello.json"]).toBe(pack["classic/levels/l01_hello.json"]);
    expect(Object.keys(body.contentFiles).some((path) => path.startsWith("sealed/"))).toBe(false);
  });

  it("再次上传同 id/slug 递增版本而不是新建课程", async () => {
    const f = fixture();
    const admin = await setup(f);
    const first = classicDemoPack();
    expect((await f.call("/api/v1/admin/courses", { pack: first }, admin)).status).toBe(201);

    const second = classicDemoPack();
    const course = classicJson<Record<string, unknown>>(second, "classic/course.json");
    putClassicJson(second, "classic/course.json", { ...course, title: "第一行代码：改版", version: "1.0.1" });
    expect((await f.call("/api/v1/admin/courses", { pack: second }, admin)).status).toBe(201);

    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM courses").get()?.n).toBe(1);
    const detail = await f.call("/api/v1/editor/courses/classic-demo", undefined, admin);
    expect(detail.status).toBe(200);
    const body = await detail.json() as { course: EditorCourse; contentFiles: Record<string, string> };
    expect(body.course).toMatchObject({ id: "classic-demo", version: "2", status: "published" });
    expect(JSON.parse(body.contentFiles["classic/course.json"]!).title).toBe("第一行代码：改版");
  });

  it("删除已发布课程时同时清理版本、编辑草稿、学员进度并写审计", async () => {
    const f = fixture();
    const admin = await setup(f);
    expect((await f.call("/api/v1/admin/courses", { pack: classicDemoPack() }, admin)).status).toBe(201);
    const adminId = f.db.sqlite.prepare("SELECT id FROM users WHERE username='admin'").get()?.id;
    expect(adminId).toBeTruthy();
    f.db.sqlite.prepare("INSERT INTO progress (user_id, course_id, data_json, updated_at) VALUES (?1,'classic-demo','{}',?2)")
      .run(adminId!, new Date().toISOString());

    const deleted = await f.call("/api/v1/editor/courses/classic-demo", undefined, admin, "DELETE");
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true, courseId: "classic-demo" });

    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM courses").get()?.n).toBe(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM course_versions").get()?.n).toBe(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM progress").get()?.n).toBe(0);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM admin_audit_events WHERE action='course_deleted'").get()?.n).toBe(1);
    expect((await f.call("/api/v1/editor/courses/classic-demo", undefined, admin)).status).toBe(404);
    expect((await f.call("/api/v1/editor/courses", undefined, admin)).status).toBe(200);
  });
});
