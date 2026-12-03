/* CodeQuest Service Worker：运行时资产按需缓存（设计书 §5.2 / §9）。
   课程包严禁进 SW 缓存——只缓存公开的 wasm 运行时与非课程内容资源。
   大文件不在这里 install 时一次性预取：应用进入对应语言页签时会主动写入同一缓存并显示进度。 */
const CACHE = "codequest-runtime-v1";
// c2w VM Worker 直接使用 Cache API；Service Worker 更新时不得清掉这份持久工件缓存。
const C2W_CACHE = "codequest-c2w-runtime-v1";
const CORE = [
  "/", "/index.html", "/shell-applets.txt", "/container-environments.json",
  "/pyodide/asset-receipts.json", "/clang/asset-receipts.json", "/java/asset-receipts.json", "/java/manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(CORE.map(async (url) => {
      const response = await fetch(url, { cache: "reload" });
      if (response.ok) await cache.put(url, response.clone());
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE && name !== C2W_CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  // Range 请求用于断点续传，必须直连网络，不能把 206 分片当作完整工件写进缓存。
  if (event.request.headers.has("range")) return;
  if (!/^\/(clang|java|pyodide)\//.test(url.pathname) && url.pathname !== "/shell-applets.txt") return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(event.request);
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.status === 200) await cache.put(event.request, response.clone());
    return response;
  })());
});
