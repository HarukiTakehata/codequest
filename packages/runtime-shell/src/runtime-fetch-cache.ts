export const RUNTIME_ASSET_CACHE = "codequest-runtime-v1";

const nativeFetch = globalThis.fetch.bind(globalThis);
let installed = false;

/**
 * 在运行时 Worker 内安装 Cache API 读取包装。
 *
 * 应用进入语言页签时已把工件写入 `codequest-runtime-v1`；这里先查同一份缓存，未命中再走网络。
 * 这样即使 Service Worker 尚未接管首次访问，Python / C++ 也不会在每次运行时重新下载大文件。
 */
export function installRuntimeAssetFetch(prefixes: readonly string[]): void {
  if (installed) return;
  installed = true;
  const base = globalThis.location?.href;
  globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method.toUpperCase() !== "GET") return nativeFetch(input, init);
    const request = input instanceof Request ? input : new Request(input, init);
    const requestHeaders = new Headers(init?.headers ?? request.headers);
    if (requestHeaders.has("range")) return nativeFetch(input, init);
    let url: URL;
    try {
      url = new URL(request.url, base);
    } catch {
      return nativeFetch(input, init);
    }
    if (!prefixes.some((prefix) => url.pathname.startsWith(prefix))) return nativeFetch(input, init);

    let cache: Cache | null = null;
    try { cache = await globalThis.caches?.open(RUNTIME_ASSET_CACHE) ?? null; } catch { /* 隐私模式下降级 */ }
    const key = url.href;
    if (cache) {
      const cached = await cache.match(key).catch(() => undefined);
      if (cached) return cached;
    }
    const response = await nativeFetch(input, init);
    if (cache && response.status === 200) {
      try { await cache.put(key, response.clone()); } catch { /* 配额不足时仍允许本次运行 */ }
    }
    return response;
  };
}
