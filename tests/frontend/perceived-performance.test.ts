import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding?: string): string }>("node:fs");
const crypto = builtin<{ createHash(name: string): { update(data: string, encoding: string): { digest(encoding: string): string } } }>("node:crypto");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("首次使用感知优化：首屏骨架与等待态", () => {
  it("index.html 在 #root 内内联首屏骨架，主题脚本的 CSP hash 与头部一致", () => {
    const html = read("apps/web/index.html");
    expect(html).toContain('<div id="root">');
    expect(html).toContain("cq-boot");
    // 骨架必须在 React 入口之前就存在，否则起不到覆盖白屏的作用。
    expect(html.indexOf("cq-boot")).toBeLessThan(html.indexOf("/src/main.tsx"));
    // 只保留首帧主题/启用样式表这一个内联脚本，并用 CSP hash 放行。
    const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    expect(inlineScripts).toHaveLength(1);
    const hash = `sha256-${crypto.createHash("sha256").update(inlineScripts[0][1], "utf8").digest("base64")}`;
    expect(read("apps/web/public/_headers")).toContain(hash);
    expect(read("src/index.ts")).toContain(hash);
  });

  it("等待态复用 tip 词表，并在长等待后补弱网提示", () => {
    const boot = read("apps/web/src/components/BootStatus.tsx");
    expect(boot).toContain("pickLoadingTip");
    expect(boot).toContain("boot.slowHint");
    // tip 与弱网提示都必须延迟出现，避免快速结束时时一闪而过。
    expect(boot).toMatch(/TIP_AFTER_MS\s*=\s*\d+/);
    expect(boot).toMatch(/SLOW_HINT_AFTER_MS\s*=\s*\d+/);
  });

  it("鉴权探测并行发出，并复用 HTML 内联脚本的提前探测", () => {
    const app = read("apps/web/src/App.tsx");
    expect(app).toContain("Promise.allSettled([api.setupStatus(), api.me()])");
    expect(app).toContain("__cqBoot");
    expect(app).not.toContain("const setup = await api.setupStatus();");
    expect(read("apps/web/index.html")).toContain("window.__cqBoot");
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
