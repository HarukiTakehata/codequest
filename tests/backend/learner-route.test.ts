import { describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import type { Env } from "../../src/types";

const learnerHtml = '<!doctype html><meta name="codequest-app" content="learner"><div id="root"></div>';
const adminHtml = '<!doctype html><meta name="codequest-app" content="admin"><div id="root"></div>';

function assets(files: Record<string, string>, spaFallback = false): Fetcher {
  return {
    async fetch(input: Request) {
      const path = new URL(input.url).pathname;
      const body = files[path] ?? (spaFallback ? files["/index.html"] : undefined);
      if (body === undefined) return new Response("missing", { status: 404 });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": path.endsWith(".js") ? "text/javascript" : "text/html" },
      });
    },
  } as unknown as Fetcher;
}

function call(path: string, fetcher?: Fetcher, headers?: Record<string, string>) {
  const env = { ...(fetcher ? { ASSETS: fetcher } : {}) } as Env;
  return createApp().fetch(new Request(`https://test.local${path}`, { headers }), env, {
    waitUntil() {}, passThroughOnException() {},
  } as unknown as ExecutionContext);
}

function expectLearnerHeaders(response: Response, path: string) {
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp, path).toContain("default-src 'self'");
  expect(csp, path).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp, path).toContain("worker-src 'self' blob:");
  expect(csp, path).not.toContain("'unsafe-eval'");
  expect(csp, path).toContain("style-src 'self' 'unsafe-inline'");
  expect(csp, path).toContain("font-src 'self'");
  expect(csp, path).toContain("frame-ancestors 'self'");
  expect(csp, path).not.toContain("frame-ancestors 'none'");
  expect(response.headers.get("x-frame-options"), path).toBe("SAMEORIGIN");
  expect(response.headers.get("referrer-policy"), path).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options"), path).toBe("nosniff");
  expect(response.headers.get("cross-origin-opener-policy"), path).toBe("same-origin");
  expect(response.headers.get("cross-origin-embedder-policy"), path).toBe("require-corp");
  expect(response.headers.get("cross-origin-resource-policy"), path).toBe("same-origin");
}

describe("学习端显式页面路由", () => {
  it("已知页面与课程深链接统一返回学习端 index，并使用 no-cache", async () => {
    const fetcher = assets({ "/index.html": learnerHtml, "/admin/index.html": adminHtml });
    for (const path of ["/setup", "/login", "/forgot", "/reset", "/password", "/courses", "/courses/", "/courses/demo", "/free", "/container", "/preview/classic"]) {
      const response = await call(path, fetcher);
      const html = await response.text();
      expect(response.status, path).toBe(200);
      expect(html, path).toContain('name="codequest-app" content="learner"');
      expect(html, path).not.toContain('name="codequest-app" content="admin"');
      expect(response.headers.get("cache-control"), path).toBe("no-cache");
      expectLearnerHeaders(response, path);
    }
  });

  it("公开文档及深链接按静态 HTML 返回，不经过学习端或登录门禁", async () => {
    const docsHtml = '<!doctype html><meta name="generator" content="Docusaurus v3.10.2"><div id="__docusaurus"></div>';
    const fetcher = assets({
      "/docs": docsHtml,
      "/docs/": docsHtml,
      "/docs/index.html": docsHtml,
      "/docs/editor/map": docsHtml,
      "/docs/editor/map/": docsHtml,
      "/docs/editor/map/index.html": docsHtml,
      "/index.html": learnerHtml,
    }, true);
    for (const path of ["/docs", "/docs/", "/docs/editor/map"]) {
      const response = await call(path, fetcher);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("location"), path).toBeNull();
      const html = await response.text();
      expect(html, path).toContain('id="__docusaurus"');
      expect(html, path).not.toContain('content="learner"');
    }
  });

  it("未知导航路径仍由 SPA fallback 返回学习端 HTML，并补齐安全头", async () => {
    const response = await call("/missing-page", assets({ "/index.html": learnerHtml }, true));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('name="codequest-app" content="learner"');
    expectLearnerHeaders(response, "/missing-page");
  });

  it("API 未知路径保持 JSON 鉴权错误，不回退到学习端 HTML", async () => {
    const response = await call("/api/v1/missing", assets({ "/index.html": learnerHtml }, true));
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });

  it("缺失或错误应用标记的学习端产物明确返回 404", async () => {
    const missing = await call("/courses", assets({}));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("学习端未构建");

    const wrongApp = await call("/free", assets({ "/index.html": adminHtml }));
    expect(wrongApp.status).toBe(404);
    expect(await wrongApp.text()).toContain("学习端未构建");
  });

  it("浏览器带 If-None-Match 重新验证时仍返回完整学习端 HTML", async () => {
    const fetcher = {
      async fetch(input: Request) {
        if (input.headers.has("if-none-match") || input.headers.has("if-modified-since")) {
          return new Response(null, { status: 304 });
        }
        return new Response(learnerHtml, { status: 200, headers: { "Content-Type": "text/html", ETag: '"learner-v1"' } });
      },
    } as unknown as Fetcher;
    const response = await call("/courses", fetcher, { "If-None-Match": '"learner-v1"' });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('name="codequest-app" content="learner"');
  });

  it("静态资源仍按原路径读取，缺失资源不会进入页面路由", async () => {
    const fetcher = assets({ "/assets/app.js": "console.log('learner')" });
    const response = await call("/assets/app.js", fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/javascript");
    expect(await response.text()).toBe("console.log('learner')");

    const missing = await call("/assets/missing.js", fetcher);
    expect(missing.status).toBe(404);
  });
});
