import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding?: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("首次使用感知优化：首屏骨架与等待态", () => {
  it("index.html 在 #root 内内联首屏骨架，且不使用内联 script（遵守 CSP）", () => {
    const html = read("apps/web/index.html");
    expect(html).toContain('<div id="root">');
    expect(html).toContain("cq-boot");
    // 骨架必须在 React 入口之前就存在，否则起不到覆盖白屏的作用。
    expect(html.indexOf("cq-boot")).toBeLessThan(html.indexOf("/src/main.tsx"));
    // 学习端 CSP 是 script-src 'self'，内联脚本会被拦截。
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });

  it("等待态复用 tip 词表，并在长等待后补弱网提示", () => {
    const boot = read("apps/web/src/components/BootStatus.tsx");
    expect(boot).toContain("pickLoadingTip");
    expect(boot).toContain("boot.slowHint");
    // tip 与弱网提示都必须延迟出现，避免快速结束时时一闪而过。
    expect(boot).toMatch(/TIP_AFTER_MS\s*=\s*\d+/);
    expect(boot).toMatch(/SLOW_HINT_AFTER_MS\s*=\s*\d+/);
  });

  it("鉴权探测并行发出，不再串行等待两个 RTT", () => {
    const app = read("apps/web/src/App.tsx");
    expect(app).toContain("Promise.allSettled([api.setupStatus(), api.me()])");
    expect(app).not.toContain("const setup = await api.setupStatus();");
  });

  it("SW 预取改为消息驱动：install 阶段不再抢首屏带宽", () => {
    const sw = read("apps/web/public/sw.js");
    const install = sw.slice(sw.indexOf('addEventListener("install"'), sw.indexOf("async function prefetchCore"));
    expect(install).not.toContain("caches.open");
    expect(sw).toContain('event.data?.type === "prefetch-core"');
    expect(read("apps/web/src/main.tsx")).toContain('postMessage({ type: "prefetch-core" })');
  });

  it("切换语言会中止旧运行时下载，避免抢带宽", () => {
    const session = read("apps/web/src/runtime-session.ts");
    expect(session).toContain("new AbortController()");
    expect(session).toContain("task.controller.abort()");
    const preload = read("apps/web/src/runtime-preload.ts");
    expect(preload).toContain("signal: options.signal");
  });
});
