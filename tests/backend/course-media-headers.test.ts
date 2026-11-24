import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { classicDemoPack } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

const PNG_BYTES = Buffer.from("89504e470d0a1a0a", "hex");

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    // 学习端目录/文件路由以课程内容存储启用；D1 正文回退足够覆盖响应头。
    CQ_CONTENT: new MemoryR2().asR2(),
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string, extra?: Record<string, string>) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, env, call };
}

async function setup(f: ReturnType<typeof fixture>): Promise<string> {
  const response = await f.call("/api/v1/setup", {
    instance_name: "课程媒体响应头测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

function packWithMedia(): Record<string, string> {
  const pack = classicDemoPack();
  pack["media/logo.svg"] = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  pack["media/pixel.png"] = `data:image/png;base64,${PNG_BYTES.toString("base64")}`;
  const now = "2026-12-03T00:00:00.000Z";
  for (const asset of ["logo", "pixel"]) {
    pack[`licenses/${asset}.json`] = JSON.stringify({
      schemaVersion: 1, id: `lic_${asset}`, asset, license: "CC0-1.0",
      author: "CodeQuest Contributors", source: "tests/backend/course-media-headers.test.ts", registeredAt: now,
    });
  }
  return pack;
}

describe("课程媒体响应头", () => {
  it("SVG 以附件下载并带 sandbox CSP，媒体支持 ETag/304，PNG 不受影响", async () => {
    const f = fixture();
    const admin = await setup(f);
    const uploaded = await f.call("/api/v1/admin/courses", { pack: packWithMedia() }, admin);
    expect(uploaded.status, await uploaded.text()).toBe(201);

    const svgPath = "/api/v1/courses/classic-demo/files/media/logo.svg";
    const svg = await f.call(svgPath, undefined, admin);
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    expect(svg.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(svg.headers.get("content-disposition")).toBe("attachment");
    expect(svg.headers.get("cache-control")).toBe("private, no-cache");
    expect(svg.headers.get("x-content-type-options")).toBe("nosniff");
    const svgEtag = svg.headers.get("etag");
    expect(svgEtag).toMatch(/^"[a-f0-9]{64}-[a-f0-9]{64}"$/);
    expect(await svg.text()).toContain("<script>");

    const svgCached = await f.call(svgPath, undefined, admin, "GET", { "If-None-Match": svgEtag! });
    expect(svgCached.status).toBe(304);
    expect(await svgCached.text()).toBe("");
    expect(svgCached.headers.get("etag")).toBe(svgEtag);
    expect(svgCached.headers.get("cache-control")).toBe("private, no-cache");
    expect(svgCached.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(svgCached.headers.get("content-disposition")).toBe("attachment");

    const pngPath = "/api/v1/courses/classic-demo/files/media/pixel.png";
    const png = await f.call(pngPath, undefined, admin);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("content-security-policy")).toBeNull();
    expect(png.headers.get("content-disposition")).toBeNull();
    expect(png.headers.get("cache-control")).toBe("private, no-cache");
    expect(png.headers.get("x-content-type-options")).toBe("nosniff");
    const pngEtag = png.headers.get("etag");
    expect(pngEtag).toMatch(/^"[a-f0-9]{64}-[a-f0-9]{64}"$/);
    expect(pngEtag).not.toBe(svgEtag);
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(new Uint8Array(PNG_BYTES));

    const pngCached = await f.call(pngPath, undefined, admin, "GET", { "If-None-Match": pngEtag! });
    expect(pngCached.status).toBe(304);
    expect(pngCached.headers.get("etag")).toBe(pngEtag);
    expect(pngCached.headers.get("content-security-policy")).toBeNull();
    expect(pngCached.headers.get("content-disposition")).toBeNull();
  });
});
