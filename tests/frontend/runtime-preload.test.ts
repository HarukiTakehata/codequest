import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preloadRuntimeAssets, RUNTIME_CACHE_NAME } from "../../apps/web/src/runtime-preload";

const encoder = new TextEncoder();

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

class MemoryCache {
  readonly entries = new Map<string, Response>();
  readonly match = vi.fn(async (key: string) => this.entries.get(key)?.clone());
  readonly put = vi.fn(async (key: string, response: Response) => { this.entries.set(key, response.clone()); });
  readonly delete = vi.fn(async (key: string) => this.entries.delete(key));
}

let cache: MemoryCache;
let open: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;
let assets: Array<{ name: string; bytes: Uint8Array; sha256: string }>;

function responseFor(url: string): Response {
  if (url.endsWith("/clang/asset-receipts.json")) {
    return new Response(JSON.stringify(Object.fromEntries(assets.map((asset) => [
      asset.name,
      { bytes: asset.bytes.byteLength, sha256: asset.sha256 },
    ]))), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  const asset = assets.find((item) => url.endsWith(`/clang/${item.name}`));
  if (!asset) return new Response("missing", { status: 404 });
  return new Response(asset.bytes as unknown as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(asset.bytes.byteLength) },
  });
}

beforeEach(async () => {
  assets = [
    { name: "bin/clang.wasm.gz", bytes: encoder.encode("clang-bytes"), sha256: "" },
    { name: "bin/sysroot.tar.gz", bytes: encoder.encode("sysroot"), sha256: "" },
  ];
  for (const asset of assets) asset.sha256 = await sha256(asset.bytes);
  cache = new MemoryCache();
  open = vi.fn(async () => cache);
  vi.stubGlobal("caches", { open });
  fetchMock = vi.fn(async (input: RequestInfo | URL) => responseFor(String(input)));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("运行时文件预取（与 Service Worker 共用缓存）", () => {
  it("进入语言页签时写入 Cache Storage 并报告完整进度", async () => {
    const progress: Array<{ loaded: number; total: number }> = [];

    await preloadRuntimeAssets("cpp", (state) => progress.push(state));

    expect(open).toHaveBeenCalledWith(RUNTIME_CACHE_NAME);
    expect([...cache.entries.keys()].sort()).toEqual([
      "http://localhost/clang/bin/clang.wasm.gz",
      "http://localhost/clang/bin/sysroot.tar.gz",
    ]);
    const total = assets.reduce((sum, asset) => sum + asset.bytes.byteLength, 0);
    expect(progress.at(-1)).toEqual({ loaded: total, total });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("http://localhost/clang/bin/clang.wasm.gz");
  });

  it("第二次进入直接复用缓存，不再下载大文件", async () => {
    await preloadRuntimeAssets("cpp", () => undefined);
    fetchMock.mockClear();

    await preloadRuntimeAssets("cpp", () => undefined);

    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested).toEqual(["http://localhost/clang/asset-receipts.json"]);
  });

  it("字节数或 SHA 不一致时拒绝写入缓存", async () => {
    assets[0]!.sha256 = "0".repeat(64);
    await expect(preloadRuntimeAssets("cpp", () => undefined)).rejects.toThrow("SHA-256");
    expect(cache.put).not.toHaveBeenCalled();
  });
});
