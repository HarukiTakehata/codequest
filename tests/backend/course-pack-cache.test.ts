import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import { getCachedCoursePack, rememberCoursePack } from "../../src/lib/course-cache";
import type { CourseRow, Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { classicDemoPack } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const sealed = new MemoryR2();
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    CQ_SEALED: sealed.asR2(),
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, sealed, call };
}

async function setup(f: ReturnType<typeof fixture>): Promise<string> {
  const response = await f.call("/api/v1/setup", {
    instance_name: "课程包缓存测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

async function upload(f: ReturnType<typeof fixture>, admin: string): Promise<CourseRow> {
  const response = await f.call("/api/v1/admin/courses", { pack: classicDemoPack() }, admin);
  expect(response.status, await response.text()).toBe(201);
  return f.db.sqlite.prepare("SELECT * FROM courses").get() as unknown as CourseRow;
}

describe("classic 课程包 isolate 缓存", () => {
  it("同一包连续两次 classic 请求只读一次 R2，第二次跳过 sha256 与 zod", async () => {
    const f = fixture();
    const admin = await setup(f);
    const row = await upload(f, admin);
    expect(f.sealed.gets).toEqual([]);

    const first = await f.call("/api/v1/courses/classic-demo/classic", undefined, admin);
    expect(first.status).toBe(200);
    expect(f.sealed.gets).toEqual([row.pack_key]);

    const second = await f.call("/api/v1/courses/classic-demo/classic", undefined, admin);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(f.sealed.gets).toEqual([row.pack_key]);
  });

  it("读取/校验失败不写入缓存，恢复对象后会重新读取", async () => {
    const f = fixture();
    const admin = await setup(f);
    const row = await upload(f, admin);
    f.sealed.objects.delete(row.pack_key);

    const missing = await f.call("/api/v1/courses/classic-demo/classic", undefined, admin);
    expect(missing.status).toBe(503);
    expect(f.sealed.gets).toEqual([row.pack_key]);

    f.sealed.objects.set(row.pack_key, { body: JSON.stringify(classicDemoPack()) });
    const recovered = await f.call("/api/v1/courses/classic-demo/classic", undefined, admin);
    expect(recovered.status).toBe(200);
    expect(f.sealed.gets).toEqual([row.pack_key, row.pack_key]);

    const cached = await f.call("/api/v1/courses/classic-demo/classic", undefined, admin);
    expect(cached.status).toBe(200);
    expect(f.sealed.gets).toEqual([row.pack_key, row.pack_key]);
  });

  it("缓存键包含 sha256，不同 sha 不会命中旧内容", () => {
    rememberCoursePack("cache-test/course", "sha-a", 4, { "classic/course.json": "{}" });
    expect(getCachedCoursePack("cache-test/course", "sha-a")).toEqual({ "classic/course.json": "{}" });
    expect(getCachedCoursePack("cache-test/course", "sha-b")).toBeUndefined();
  });

  it("条目数上限为 8，按 LRU 淘汰最旧包", () => {
    for (let index = 0; index < 9; index += 1) {
      rememberCoursePack(`lru-test/course-${index}`, "sha", 8, { [`file-${index}.json`]: "{}" });
    }
    expect(getCachedCoursePack("lru-test/course-0", "sha")).toBeUndefined();
    expect(getCachedCoursePack("lru-test/course-8", "sha")).toBeDefined();
  });
});
