import type { Lang } from "@codequest/judge";
import { clearPartialDownload, downloadResumable } from "@codequest/runtime-shell/src/resumable-download";

/** 与 Service Worker、c2w 共用同一个运行时缓存；进入语言页签时由应用主动预取。 */
export const RUNTIME_CACHE_NAME = "codequest-runtime-v1";

export type PreloadLang = Extract<Lang, "python" | "cpp" | "java">;

export interface RuntimeAssetProgress {
  loaded: number;
  total: number;
}

interface RuntimeAsset {
  url: string;
  bytes: number;
  sha256?: string;
}

interface Receipt {
  bytes?: unknown;
  sha256?: unknown;
}

const RECEIPTS: Record<PreloadLang, { base: string; manifest: string }> = {
  python: { base: "/pyodide/", manifest: "/pyodide/asset-receipts.json" },
  cpp: { base: "/clang/", manifest: "/clang/asset-receipts.json" },
  java: { base: "/java/", manifest: "/java/asset-receipts.json" },
};

const JAVA_WORKER_VERSION = "?v=2";

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
const CACHE_STEP_BYTES = 256 * 1024;

function absoluteUrl(path: string): string {
  return new URL(path, globalThis.location?.href ?? "http://localhost/").href;
}

function asBytes(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

async function loadAssets(lang: PreloadLang): Promise<RuntimeAsset[]> {
  const { base, manifest } = RECEIPTS[lang];
  const response = await fetch(absoluteUrl(manifest), { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`运行时清单加载失败 (HTTP ${response.status}): ${manifest}`);
  }
  const receipts = await response.json() as Record<string, Receipt>;
  return Object.entries(receipts)
    .filter(([, receipt]) => receipt && typeof receipt === "object")
    .map(([name, receipt]) => ({
      url: absoluteUrl(`${base}${name}${lang === "java" && name === "worker-java.js" ? JAVA_WORKER_VERSION : ""}`),
      bytes: asBytes(receipt.bytes),
      sha256: typeof receipt.sha256 === "string" && SHA256_PATTERN.test(receipt.sha256)
        ? receipt.sha256.toLowerCase()
        : undefined,
    }));
}

async function openRuntimeCache(): Promise<Cache | null> {
  if (typeof globalThis.caches === "undefined") return null;
  try {
    return await globalThis.caches.open(RUNTIME_CACHE_NAME);
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("当前浏览器无法校验运行时资源");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isJavaWorkerAsset(url: string): boolean {
  return new URL(url).pathname === "/java/worker-java.js";
}

async function verifyAsset(bytes: Uint8Array<ArrayBuffer>, asset: RuntimeAsset): Promise<void> {
  if (asset.bytes && bytes.byteLength !== asset.bytes) {
    throw new Error(`运行时资源字节数不符（期望 ${asset.bytes}，实际 ${bytes.byteLength}）：${asset.url}`);
  }
  if (asset.sha256 && await sha256Hex(bytes) !== asset.sha256) {
    throw new Error(`运行时资源 SHA-256 校验失败：${asset.url}`);
  }
}

function contentTypeFor(url: string): string {
  const path = new URL(url).pathname;
  if (path.endsWith(".mjs") || path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".wasm")) return "application/wasm";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".zip")) return "application/zip";
  if (path.endsWith(".gz")) return "application/gzip";
  if (path.endsWith(".a") || path.endsWith(".bin")) return "application/octet-stream";
  return "application/octet-stream";
}

function cachedResponse(bytes: Uint8Array<ArrayBuffer>, url: string): Response {
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentTypeFor(url),
      "Content-Length": String(bytes.byteLength),
    },
  });
}

/**
 * 进入 Python / C++ / Java 页签时预取运行时大文件。
 *
 * 缓存键、缓存名与 Service Worker 完全一致，因此 Worker 里的 fetch 会直接命中同一份
 * Cache Storage；即使 Service Worker 尚未接管首次访问，本函数也会先把工件写入缓存。
 * 网络中断时，未完成字节留在 IndexedDB，下次进入同一语言从断点继续。
 */
export async function preloadRuntimeAssets(
  lang: PreloadLang,
  onProgress: (progress: RuntimeAssetProgress) => void,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  const assets = await loadAssets(lang);
  const total = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  let completed = 0;
  let reported = -1;
  const step = Math.max(CACHE_STEP_BYTES, Math.floor(total * 0.01));

  const report = (loaded: number, force = false) => {
    if (!force && loaded - reported < step) return;
    reported = loaded;
    onProgress({ loaded, total });
  };

  onProgress({ loaded: 0, total });
  const cache = await openRuntimeCache();

  for (const asset of assets) {
    // 用户切换语言时立刻停下：旧语言的下载继续跑会占满弱网带宽，
    // 让新语言的下载看起来"卡住"。已下载的分块仍留在 IndexedDB，下次可续传。
    options.signal?.throwIfAborted();
    // Worker 脚本不能使用合成的 Response 写入缓存：Service Worker 返回无原始 URL 的合成响应时，
    // 浏览器会把 Java Worker 当作不可用脚本。这里强制删除旧条目并从网络缓存真实响应。
    if (lang === "java" && isJavaWorkerAsset(asset.url)) {
      if (cache) {
        try { await cache.delete(asset.url); } catch { /* 旧合成响应可能已被清理 */ }
      }
      const response = await fetch(asset.url, { cache: "reload", signal: options.signal });
      if (!response.ok) {
        throw new Error(`运行时资源加载失败 (HTTP ${response.status}): ${asset.url}`);
      }
      const copy = response.clone();
      const bytes = new Uint8Array(await response.arrayBuffer());
      await verifyAsset(bytes, asset);
      if (cache) {
        try { await cache.put(asset.url, copy); } catch { /* 配额或隐私模式下降级 */ }
      }
      completed += bytes.byteLength;
      report(completed, true);
      continue;
    }

    const cached = cache ? await cache.match(asset.url).catch(() => undefined) : undefined;
    if (cached) {
      const cachedBytes = asBytes(Number(cached.headers.get("content-length"))) || asset.bytes;
      if (!asset.bytes || !cachedBytes || cachedBytes === asset.bytes) {
        completed += asset.bytes || cachedBytes;
        report(completed, true);
        void clearPartialDownload(asset.url);
        continue;
      }
      if (cache) {
        try { await cache.delete(asset.url); } catch { /* 损坏缓存可能已被浏览器清理 */ }
      }
    }

    const bytes = await downloadResumable(asset.url, {
      expectedBytes: asset.bytes || undefined,
      expectedSha256: asset.sha256,
      signal: options.signal,
      onProgress: (assetLoaded) => report(completed + assetLoaded),
    });
    completed += bytes.byteLength;
    if (cache) {
      try { await cache.put(asset.url, cachedResponse(bytes, asset.url)); } catch { /* 配额或隐私模式下降级 */ }
    }
    report(completed, true);
  }

  onProgress({ loaded: total || completed, total: total || completed });
}
