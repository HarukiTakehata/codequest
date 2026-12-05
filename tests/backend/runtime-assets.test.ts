import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

function fixture(withObject: boolean) {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const bytes = Uint8Array.from([0, 97, 115, 109, 1, 2, 3, 4, 5, 6]);
  const object = withObject ? {
    httpEtag: '"test-etag"',
    size: bytes.byteLength,
  } : null;
  const keys: string[] = [];
  const bucket = {
    head: async () => object,
    get: async (_key: string, options?: { range?: { offset: number; length: number } }) => {
      keys.push(_key);
      if (!object) return null;
      if (options?.range) {
        const body = bytes.slice(options.range.offset, options.range.offset + options.range.length);
        return {
          body: new Response(body).body,
          httpEtag: object.httpEtag,
          size: body.byteLength,
          range: options.range,
        };
      }
      return {
        body: new Response(bytes).body,
        httpEtag: object.httpEtag,
        size: bytes.byteLength,
      };
    },
  } as unknown as R2Bucket;
  const env = { DB: db.asD1(), CQ_SHELL: bucket, TOKEN_PEPPER: "test" } as Env;
  const app = createApp();
  return {
    fetch: (path: string, headers: Record<string, string> = {}) =>
      app.fetch(new Request(`https://test.local${path}`, { headers }), env),
    keys,
  };
}

describe("container2wasm 运行时工件路由（R2）", () => {
  it("未上传工件时返回 404 并提示上传命令", async () => {
    const response = await fixture(false).fetch("/runtime/cq-dev-shell.wasm");
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("runtime:upload");
  });

  it("已上传工件以 application/wasm 返回 zstd 原始字节，并带跨源隔离头", async () => {
    const response = await fixture(true).fetch("/runtime/cq-dev-shell.wasm");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/wasm");
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("content-length")).toBe("10");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(response.headers.get("cross-origin-embedder-policy")).toBe("require-corp");
    expect(response.headers.get("etag")).toBe('"test-etag"');
    expect(response.headers.get("cache-control")).toContain("immutable");
  });

  it("支持 Range 断点续传并返回 206/Content-Range", async () => {
    const app = fixture(true);
    const response = await app.fetch("/runtime/cq-dev-shell.wasm", { Range: "bytes=2-5" });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(response.headers.get("content-length")).toBe("4");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([115, 109, 1, 2]);
  });

  it("支持开放结尾与后缀 Range", async () => {
    const open = await fixture(true).fetch("/runtime/cq-dev-shell.wasm", { Range: "bytes=6-" });
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe("bytes 6-9/10");
    expect(open.headers.get("content-length")).toBe("4");

    const suffix = await fixture(true).fetch("/runtime/cq-dev-shell.wasm", { Range: "bytes=-3" });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(suffix.headers.get("content-length")).toBe("3");
  });

  it("非法 Range 返回 416，If-Range 不匹配时回退完整 200", async () => {
    const app = fixture(true);
    const invalid = await app.fetch("/runtime/cq-dev-shell.wasm", { Range: "bytes=20-" });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe("bytes */10");

    const stale = await app.fetch("/runtime/cq-dev-shell.wasm", {
      Range: "bytes=2-5",
      "If-Range": '"other-etag"',
    });
    expect(stale.status).toBe(200);
    expect(stale.headers.get("content-range")).toBeNull();
    expect(await stale.arrayBuffer()).toHaveProperty("byteLength", 10);
  });

  it("不再提供旧 cq-minimal 兼容路由", async () => {
    const app = fixture(true);
    const response = await app.fetch("/runtime/cq-minimal.wasm");
    expect(response.status).toBe(404);
    expect(app.keys).toEqual([]);
  });

  it("按语言读取对应 c2w 工件", async () => {
    const app = fixture(true);
    const response = await app.fetch("/runtime/cq-dev-java.wasm?bytes=123");
    expect(response.status).toBe(200);
    expect(app.keys).toEqual(["runtime/cq-dev-java.wasm.zst"]);
    expect(response.headers.get("cache-control")).toContain("immutable");
  });

  it("拒绝未知语言环境", async () => {
    const app = fixture(true);
    const response = await app.fetch("/runtime/cq-dev-rust.wasm");
    expect(response.status).toBe(404);
    expect(app.keys).toEqual([]);
  });

  it("公开访问，不需要登录会话", async () => {
    const response = await fixture(true).fetch("/runtime/cq-dev-shell.wasm");
    expect(response.status).not.toBe(401);
  });
});
