#!/usr/bin/env node
// classic 教师笔记 Markdown/KaTeX 定向验收：静态编辑器产物 + 真实学习端预览 iframe + Chromium/Edge。
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "apps/web/dist");
const editorDist = resolve(dist, "editor");
const editorIndex = resolve(editorDist, "index.html");
const webIndex = resolve(dist, "index.html");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".ico": "image/x-icon",
};

try {
  assert((await stat(editorIndex)).isFile(), "缺少 apps/web/dist/editor/index.html");
  assert((await stat(webIndex)).isFile(), "缺少 apps/web/dist/index.html（教师笔记由真实学习端预览 iframe 渲染）");
} catch (error) {
  console.error("请先运行 npm run build:web && npm run build:editor。", error instanceof Error ? error.message : error);
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    if (pathname === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    if (pathname === "/editor") {
      res.writeHead(302, { Location: "/editor/" }).end();
      return;
    }
    const isEditor = pathname.startsWith("/editor/");
    const base = isEditor ? editorDist : dist;
    const relative = isEditor ? pathname.slice("/editor/".length) : pathname.replace(/^\/+/, "");
    const candidate = resolve(base, relative || "index.html");
    if (!candidate.startsWith(`${base}/`)) {
      res.writeHead(403).end();
      return;
    }
    let target = candidate;
    try {
      if ((await stat(target)).isDirectory()) target = resolve(target, "index.html");
    } catch {
      if (extname(pathname)) {
        res.writeHead(404).end();
        return;
      }
      target = isEditor ? editorIndex : webIndex;
    }
    res.writeHead(200, {
      "Content-Type": mime[extname(target)] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": [
        "default-src 'self'",
        "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join("; "),
    }).end(await readFile(target));
  } catch {
    res.writeHead(500).end();
  }
});

await new Promise((done, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", done);
});

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.C2W_BROWSER ?? process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // 静态验收不安装运行时 Service Worker。
  await context.addInitScript(() => {
    try {
      if (navigator.serviceWorker) Object.defineProperty(navigator.serviceWorker, "register", { value: () => Promise.resolve({}) });
    } catch { /* ignore locked-down browsers */ }
  });
  const page = await context.newPage();
  const errors = [];
  let externalRequests = 0;
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "example.test") externalRequests += 1;
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/editor/`);
  // P5b-2 起编辑区按课程/关卡/对话分页；教师笔记位于关卡页签。
  await page.getByTestId("classic-tab-levels").click();
  await page.getByTestId("classic-teacher-content-input").waitFor({ state: "visible" });
  await page.getByTestId("classic-teacher-content-input").fill("# 公式\n\n**重点**：$a^2+b^2=c^2$。\n\n$$\\sum_{i=1}^{20} i^2 = \\frac{20\\cdot21\\cdot41}{6}$$\n\n<script>window.__markdownXss = true</script>\n\n![remote](https://example.test/image.png) [bad](javascript:alert(1))");
  // 教师笔记不再在编辑器内重复渲染，由真实学习端预览 iframe 展示。
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-student-preview"]')?.getAttribute("data-status") === "ready");
  const player = page.frameLocator('[data-testid="classic-preview-frame"]');
  const documentBlock = player.getByTestId("classic-document");
  await documentBlock.waitFor({ state: "visible" });
  const preview = documentBlock.locator(".classic-document-content");
  await preview.locator(".katex").first().waitFor();
  assert.ok(await preview.locator(".katex").count() >= 2, "teacher notes should render inline and display math");
  assert.equal(await preview.locator(".katex-display").count(), 1);
  assert.equal(await preview.locator("strong").innerText(), "重点");
  assert.equal(await preview.locator("script, img").count(), 0, "raw HTML and Markdown images must stay disabled");
  assert.equal(await preview.locator('[href^="javascript:"]').count(), 0);
  const previewFrame = page.frames().find((frame) => frame.url().includes("/preview/classic"));
  assert(previewFrame, "learner preview iframe should be loaded");
  assert.equal(await previewFrame.evaluate(() => window.__markdownXss === undefined), true);
  assert.equal(externalRequests, 0, "teacher Markdown must not request remote images");
  await previewFrame.evaluate(() => document.fonts.ready);
  assert.equal(await previewFrame.evaluate(() => document.fonts.check("16px KaTeX_Main")), true);
  assert.match(await preview.locator(".katex").first().evaluate((node) => getComputedStyle(node).fontFamily), /KaTeX/);

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "long KaTeX formulas must not overflow the narrow editor page");
  assert.deepEqual(errors, []);
  console.log("PASS classic 教师笔记：Markdown 强调、KaTeX 行内/块式公式、本地字体、安全降级与窄屏无溢出");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
