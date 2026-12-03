import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding?: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("自由模式运行时预取与常驻 Worker", () => {
  it("进入语言页签即预取大文件，并在运行时就绪前禁用运行", () => {
    const free = read("apps/web/src/components/FreeMode.tsx");
    expect(free).toContain("prepareRuntime");
    expect(free).toContain("resetRuntimePreparation");
    expect(free).toContain("disposeRuntime");
    expect(free).toContain('kind="runtime"');
    expect(free).toContain("!runtimeReady");
    expect(free).toContain("runtimeState.phase !== \"ready\"");
    const session = read("apps/web/src/runtime-session.ts");
    expect(session).toContain("preloadRuntimeAssets");
    expect(session).toContain("warmRuntime");
    expect(session).toContain("disposeRuntime");
  });

  it("预取使用与 Service Worker 相同的缓存名，且不重复下载", () => {
    const preload = read("apps/web/src/runtime-preload.ts");
    expect(preload).toContain('"codequest-runtime-v1"');
    expect(preload).toContain("cache.match");
    expect(preload).toContain("cache.put");
    expect(preload).toContain("downloadResumable");
    expect(preload).toContain("asset-receipts.json");
    expect(preload).toContain("expectedSha256");
  });

  it("Java Worker 缓存真实网络响应，避免合成 Response 导致 Worker 加载失败", () => {
    const preload = read("apps/web/src/runtime-preload.ts");
    expect(preload).toContain("isJavaWorkerAsset");
    expect(preload).toContain("cache.delete(asset.url)");
    expect(preload).toContain("cache.put(asset.url, copy)");
    expect(preload).toContain('cache: "reload"');
  });

  it("Python / C++ 客户端复用常驻 Worker，并提供预热与释放入口", () => {
    const python = read("packages/runtime-pyodide/src/client.ts");
    expect(python).toContain("export function warmPython");
    expect(python).toContain("export function disposePython");
    expect(python).toContain("let queue");
    expect(python).toContain('type: "preload"');
    const cpp = read("packages/runtime-clang/src/online-client.ts");
    expect(cpp).toContain("export function warmCpp");
    expect(cpp).toContain("export function disposeCpp");
    expect(cpp).toContain("let queue");
    expect(cpp).toContain('type: "preload"');
    const java = read("packages/runtime-java/src/client.ts");
    expect(java).toContain("export async function warmJava");
    expect(java).toContain("export function disposeJavaRuntime");
  });

  it("Worker 内先查 Cache API，Service Worker 未接管时也不会重复下载", () => {
    const cache = read("packages/runtime-shell/src/runtime-fetch-cache.ts");
    expect(cache).toContain('"codequest-runtime-v1"');
    expect(cache).toContain("cache.match");
    expect(cache).toContain("cache.put");
    expect(read("packages/runtime-pyodide/src/worker.ts")).toContain('installRuntimeAssetFetch(["/pyodide/"])');
    expect(read("packages/runtime-clang/src/online-worker.ts")).toContain('installRuntimeAssetFetch(["/clang/"])');
  });

  it("Service Worker 不在 install 时一次性下载全部运行时大文件", () => {
    const sw = read("apps/web/public/sw.js");
    expect(sw).toContain("asset-receipts.json");
    expect(sw).not.toContain("urls.push");
  });

  it("classic 课程页同样预取当前语言运行时并等待 c2w Shell 下载完成", () => {
    const course = read("apps/web/src/components/ClassicCoursePage.tsx");
    expect(course).toContain("prepareRuntime");
    expect(course).toContain("resetRuntimePreparation");
    expect(course).toContain("disposeRuntime");
    expect(course).toContain('kind="runtime"');
    expect(course).toContain("!runtimeReady");
    expect(course).toContain("waitForContainerStart");
    expect(course).toContain("timeoutMs: canTrackProgress ? 15_000 : 180_000");
  });
});
