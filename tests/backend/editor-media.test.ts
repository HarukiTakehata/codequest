import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import { sha256Hex } from "../../src/lib/crypto";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fixture(content?: MemoryR2, registration = false) {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    ...(registration ? { REGISTRATION_ENABLED: "true" } : {}),
    ...(content ? { CQ_CONTENT: content.asR2() } : {}),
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
    instance_name: "编辑器媒体测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

function uploadBody(overrides: Record<string, unknown> = {}) {
  return {
    name: "upload.png",
    mime: "image/png",
    bytesBase64: Buffer.from(PNG_BYTES).toString("base64"),
    license: { asset: "hero", license: "CC0-1.0", author: "Tester", source: "test-fixture" },
    ...overrides,
  };
}

describe("编辑器媒体上传", () => {
  it("合法 PNG 写入 CQ_CONTENT 的 blob/<sha256> 并返回前端期望字段", async () => {
    const content = new MemoryR2();
    const f = fixture(content);
    const admin = await setup(f);
    const response = await f.call("/api/v1/editor/media", uploadBody(), admin);
    expect(response.status).toBe(201);
    const payload = await json<{ mediaId: string; path: string; sha256: string; size: number }>(response);
    const sha256 = await sha256Hex(PNG_BYTES);
    expect(payload).toEqual({
      mediaId: "hero",
      path: "media/hero.png",
      sha256,
      size: PNG_BYTES.byteLength,
    });
    const object = content.objects.get(`blob/${sha256}`);
    expect(object).toBeTruthy();
    expect(object?.httpMetadata?.contentType).toBe("image/png");
    expect(object?.customMetadata).toMatchObject({ media_id: "hero", sha256, size: "8" });
  });

  it("音频进入 sounds 路径，允许自定义 media-id", async () => {
    const content = new MemoryR2();
    const f = fixture(content);
    const admin = await setup(f);
    const response = await f.call("/api/v1/editor/media", uploadBody({
      name: "upload.ogg",
      mime: "audio/ogg",
      bytesBase64: Buffer.from("OggS").toString("base64"),
      license: { asset: "music/theme", license: "ARR", author: "Tester", source: "test-fixture" },
    }), admin);
    expect(response.status).toBe(201);
    expect(await json<{ mediaId: string; path: string }>(response)).toMatchObject({
      mediaId: "music/theme", path: "sounds/music/theme.ogg",
    });
  });

  it("超过 2 MiB 返回 413，非法类型返回 415，非法 media-id/base64 返回 400", async () => {
    const content = new MemoryR2();
    const f = fixture(content);
    const admin = await setup(f);

    const oversized = await f.call("/api/v1/editor/media", uploadBody({
      bytesBase64: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64"),
    }), admin);
    expect(oversized.status).toBe(413);
    expect(await json<{ error: { code: string } }>(oversized)).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });

    const badMime = await f.call("/api/v1/editor/media", uploadBody({ name: "upload.html", mime: "text/html" }), admin);
    expect(badMime.status).toBe(415);
    expect(await json<{ error: { code: string } }>(badMime)).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });

    const mismatched = await f.call("/api/v1/editor/media", uploadBody({ mime: "image/svg+xml" }), admin);
    expect(mismatched.status).toBe(415);

    const badId = await f.call("/api/v1/editor/media", uploadBody({
      license: { asset: "../escape", license: "CC0-1.0", author: "Tester", source: "test-fixture" },
    }), admin);
    expect(badId.status).toBe(400);

    const badBase64 = await f.call("/api/v1/editor/media", uploadBody({ bytesBase64: "!!!!" }), admin);
    expect(badBase64.status).toBe(400);

    expect(content.puts).toEqual([]);
  });

  it("未登录 401、学生 403、未配置 CQ_CONTENT 503", async () => {
    const content = new MemoryR2();
    const f = fixture(content, true);
    const admin = await setup(f);
    expect((await f.call("/api/v1/editor/media", uploadBody())).status).toBe(401);

    const registered = await f.call("/api/v1/auth/register", {
      username: "student", email: "student@example.test", password: "student-password-123", display_name: "Student",
    });
    expect(registered.status).toBe(201);
    const student = registered.headers.get("set-cookie")!.split(";")[0]!;
    expect((await f.call("/api/v1/editor/media", uploadBody(), student)).status).toBe(403);
    expect((await f.call("/api/v1/editor/media", uploadBody(), admin)).status).toBe(201);

    const unconfigured = fixture();
    const unconfiguredAdmin = await setup(unconfigured);
    const response = await unconfigured.call("/api/v1/editor/media", uploadBody(), unconfiguredAdmin);
    expect(response.status).toBe(503);
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({ error: { code: "STORAGE_UNAVAILABLE" } });
  });
});
