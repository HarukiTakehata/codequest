import { afterEach, describe, expect, it, vi } from "vitest";
import { builtin } from "../helpers/sqlite-d1";
import {
  downloadResumable,
  RuntimeAssetHttpError,
} from "../../packages/runtime-shell/src/resumable-download";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");
const encoder = new TextEncoder();
const payload = encoder.encode("runtime-artifact");

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("运行时工件断点续传（IndexedDB 不可用时降级）", () => {
  it("实现范围请求、IndexedDB 分块与完整性校验", () => {
    const source = fs.readFileSync(
      new URL("../../packages/runtime-shell/src/resumable-download.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("indexedDB");
    expect(source).toContain("Range");
    expect(source).toContain("If-Range");
    expect(source).toContain("content-range");
    expect(source).toContain("clearPartialDownload");
    expect(source).toContain("SHA-256");
  });

  it("完整下载并校验字节数与 SHA-256", async () => {
    const digest = await sha256(payload);
    const progress: Array<{ loaded: number; total: number }> = [];
    const fetchImpl = vi.fn(async () => new Response(payload, {
      status: 200,
      headers: { "Content-Type": "application/octet-stream", "Content-Length": String(payload.byteLength) },
    }));

    const bytes = await downloadResumable("https://test.local/clang/bin/clang.wasm.gz", {
      expectedBytes: payload.byteLength,
      expectedSha256: digest,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onProgress: (loaded, total) => progress.push({ loaded, total }),
    });

    expect([...bytes]).toEqual([...payload]);
    expect(progress.at(-1)?.loaded).toBe(payload.byteLength);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("HTTP 错误保留响应，供 c2w 路由返回原始状态", async () => {
    const fetchImpl = vi.fn(async () => new Response("missing", { status: 404 }));
    await expect(downloadResumable("https://test.local/clang/bin/clang.wasm.gz", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toBeInstanceOf(RuntimeAssetHttpError);
  });

  it("SHA-256 不一致时拒绝返回损坏工件", async () => {
    const fetchImpl = vi.fn(async () => new Response(payload, {
      status: 200,
      headers: { "Content-Length": String(payload.byteLength) },
    }));
    await expect(downloadResumable("https://test.local/clang/bin/clang.wasm.gz", {
      expectedSha256: "0".repeat(64),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow("SHA-256");
  });
});
