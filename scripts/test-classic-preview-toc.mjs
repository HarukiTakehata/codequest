#!/usr/bin/env node
// classic 编辑器 → 真实学习端 iframe 预览验收：静态编辑器 + 学习端产物 + Chromium。
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "apps/web/dist");
const editorIndex = resolve(dist, "editor/index.html");
const webIndex = resolve(dist, "index.html");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2",
};

try {
  assert((await stat(editorIndex)).isFile(), "缺少 apps/web/dist/editor/index.html");
  assert((await stat(webIndex)).isFile(), "缺少 apps/web/dist/index.html");
} catch (error) {
  console.error("请先运行 npm run build:editor。", error instanceof Error ? error.message : error);
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    if (pathname === "/editor") {
      res.writeHead(302, { Location: "/editor/" }).end();
      return;
    }
    const previewRoute = pathname === "/preview/classic";
    if (!pathname.startsWith("/editor/") && !previewRoute && !pathname.startsWith("/assets/")) {
      res.writeHead(404).end("not found");
      return;
    }
    const base = pathname.startsWith("/editor/") ? resolve(dist, "editor") : dist;
    const relative = pathname.startsWith("/editor/")
      ? pathname.slice("/editor/".length)
      : pathname.replace(/^\/+/, "");
    let file = resolve(base, relative || "index.html");
    if (!file.startsWith(`${base}/`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    } catch {
      if (extname(pathname)) {
        res.writeHead(404).end("asset missing");
        return;
      }
      file = pathname.startsWith("/editor/") ? editorIndex : webIndex;
    }
    const workerAsset = /^\/(?:editor\/)?assets\/[^/]*worker[^/]*\.js$/.test(pathname);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": pathname.startsWith("/editor/") ? "same-origin" : "cross-origin",
      "Content-Security-Policy": workerAsset
        ? "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
        : "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
    }).end(await readFile(file));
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}/editor/`);
  await page.getByTestId("classic-workspace").waitFor({ state: "visible" });

  // Author two levels in two chapters, with a dialogue on the first level.
  await page.getByTestId("classic-add-level").click();
  await page.getByTestId("classic-level-title").fill("第一关");
  await page.getByTestId("classic-challenge-template").fill('console.log("hello");\n');
  await page.locator(".classic-explorer-item").first().click();
  await page.getByTestId("classic-add-chapter").click();
  await page.getByLabel("章节标题").nth(1).fill("进阶章节");
  await page.getByTestId("classic-add-level").click();
  await page.getByTestId("classic-level-l02").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-title").fill("第二关");
  await page.getByTestId("classic-level-chapter").selectOption({ label: "进阶章节" });
  // Every level owns its challenge; the teacher only toggles whether this level has one.
  await page.getByTestId("classic-level-has-challenge").uncheck();
  assert.equal(await page.getByTestId("classic-challenge-template").count(), 0,
    "disabling a level challenge should hide challenge fields");
  await page.getByTestId("classic-level-has-challenge").check();
  await page.getByTestId("classic-challenge-template").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-l01").click();
  await page.getByTestId("classic-add-dialogue").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  await page.getByTestId("classic-tab-course").click();
  await page.getByTestId("classic-course-info").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-dialogue-graph").count(), 0, "switching menus should unmount the previous panel");
  await page.getByTestId("classic-tab-levels").click();
  await page.getByTestId("classic-level-form").waitFor({ state: "visible" });
  assert.equal(await page.locator(".classic-flow-tabs [data-testid='classic-tab-issues']").count(), 0,
    "validation should no longer be a flow-pane tab");
  assert.equal(await page.locator(".header-count + [data-testid='validate']").count(), 1,
    "validate button should follow the header error/warning count");
  await page.getByTestId("validate").click();
  await page.locator(".issues-panel").waitFor({ state: "visible" });
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  await page.getByTestId("classic-tab-dialogues").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getByTestId("classic-tab-course").getAttribute("aria-selected"), "true", "arrow keys should switch flow-pane menus");
  await page.keyboard.press("ArrowLeft");
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  await page.getByTestId("classic-node-text-n1").fill("你好，冒险者");
  await page.getByTestId("classic-play-dialogue").click();

  // The editor hosts the real learner player in an iframe; it must not rebuild the UI.
  const iframe = page.getByTestId("classic-preview-frame");
  await iframe.waitFor({ state: "visible" });
  await page.getByTestId("classic-preview-loading").waitFor({ state: "detached" });
  const player = page.frameLocator('[data-testid="classic-preview-frame"]');
  await player.locator(".classic-page").waitFor({ state: "visible" });

  assert.equal(await page.locator('[data-testid="classic-student-workbench"]').count(), 0,
    "editor must not mount its old inline student workbench");
  assert.equal(await player.getByTestId("classic-toc").count(), 1, "real player contents sidebar should render inside the iframe");

  // Dialogue playback uses the shared fixed frame, one instance at a time.
  const frames = player.locator('[data-testid="classic-preview-frame"], [data-testid="classic-dialogue-frame"]');
  await frames.first().waitFor({ state: "visible" });
  assert.equal(await player.locator(".classic-dialogue-frame").count(), 1, "only one dialogue frame may be visible");
  const frame = player.locator(".classic-dialogue-frame");
  await frame.locator(".classic-dialogue-text").filter({ hasText: "你好，冒险者" }).waitFor();
  const placement = await frame.evaluate((node) => ({
    position: getComputedStyle(node).position,
    placement: node.getAttribute("data-fixed-placement"),
    variant: node.getAttribute("data-variant"),
    rect: node.getBoundingClientRect().toJSON(),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  }));
  assert.equal(placement.position, "fixed", "dialogue frame must stay fixed while scrolling the preview");
  assert.equal(placement.placement, "mid-top", "a dialogue without an avatar must use the fixed mid-top placement");
  assert.equal(placement.variant, "plain");
  assert.ok(placement.rect.top < placement.viewport.height / 2, "mid-top frame should sit in the upper half of the player viewport");
  assert.ok(placement.rect.left >= 0 && placement.rect.right <= placement.viewport.width + 1, "fixed dialogue must stay inside the player viewport");

  // With an avatar the same fixed frame must stay a small card, never half the preview height.
  await page.route("**/api/v1/editor/media", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ mediaId: "mentor", path: "media/mentor.png", sha256: "a".repeat(64), size: 100 }),
  }));
  await page.getByTestId("classic-media-import").click();
  const upload = page.getByTestId("classic-media-upload-dialog");
  await upload.waitFor({ state: "visible" });
  await upload.getByTestId("classic-media-file").setInputFiles({
    name: "mentor.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
  });
  await upload.getByTestId("classic-media-id").fill("mentor");
  await upload.getByTestId("classic-media-upload-submit").click();
  await upload.getByTestId("classic-media-upload-success").waitFor({ state: "visible" });
  await upload.locator(".publish-actions button").last().click();
  await upload.waitFor({ state: "detached" });
  await page.getByTestId("classic-tab-course").click();
  await page.getByTestId("classic-course-info").waitFor({ state: "visible" });
  await page.getByTestId("classic-speaker-portrait-mentor").fill("mentor");
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  await page.getByTestId("classic-play-dialogue").click();
  await frame.locator(".classic-dialogue-frame-avatar, .classic-dialogue-avatar").waitFor({ state: "visible" }).catch(async () => {
    await frame.locator(".classic-dialogue-frame[data-variant='portrait']").waitFor({ state: "visible" });
  });
  const portrait = await frame.evaluate((node) => {
    const avatar = node.querySelector(".classic-dialogue-avatar");
    const panel = node.querySelector(".classic-dialogue-panel");
    return {
      variant: node.getAttribute("data-variant"),
      placement: node.getAttribute("data-fixed-placement"),
      height: node.getBoundingClientRect().height,
      width: node.getBoundingClientRect().width,
      avatarWidth: avatar?.getBoundingClientRect().width ?? 0,
      panelLeft: panel?.getBoundingClientRect().left ?? 0,
      avatarCenter: (avatar?.getBoundingClientRect().left ?? 0) + (avatar?.getBoundingClientRect().width ?? 0) / 2,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
  assert.equal(portrait.variant, "portrait");
  assert.equal(portrait.placement, "top-left");
  assert(portrait.height < portrait.viewport.height * 0.4, `fixed avatar dialogue must not cover half the preview: ${JSON.stringify(portrait)}`);
  assert(portrait.avatarWidth < portrait.viewport.width / 3, `avatar must stay small in the preview: ${JSON.stringify(portrait)}`);
  assert(Math.abs(portrait.panelLeft - portrait.avatarCenter) <= 1, "panel must start at the avatar center");
  await page.getByTestId("classic-tab-course").click();
  await page.getByTestId("classic-course-info").waitFor({ state: "visible" });
  await page.getByTestId("classic-speaker-portrait-mentor").fill("");
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  await page.getByTestId("classic-play-dialogue").click();
  await frame.locator(".classic-dialogue-text").filter({ hasText: "你好，冒险者" }).waitFor();

  // Editing the dialogue node updates the real player through postMessage.
  await page.getByTestId("classic-node-text-n1").fill("你好，新的冒险者");
  await frame.locator(".classic-dialogue-text").filter({ hasText: "你好，新的冒险者" }).waitFor();

  // Navigate with the real player's contents, not an editor-side level switcher.
  const toggle = player.getByTestId("classic-toc-toggle");
  const toc = player.getByTestId("classic-toc");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "the narrow editor preview pane should collapse contents by default");
  await toggle.click();
  await toc.waitFor({ state: "visible" });
  assert.deepEqual(await toc.locator(".classic-chapter h3").allInnerTexts(), ["第一章节", "进阶章节"]);
  assert.equal(await player.getByTestId("classic-level-l01").getAttribute("aria-current"), "page");
  await player.getByTestId("classic-level-l02").click();
  await toc.waitFor({ state: "hidden" });
  await player.locator(".classic-level-head h2").filter({ hasText: "第二关" }).waitFor();
  await toggle.click();
  await toc.waitFor({ state: "visible" });
  assert.equal(await player.getByTestId("classic-level-l02").getAttribute("aria-current"), "page");
  await player.getByTestId("classic-level-l01").click();
  await toc.waitFor({ state: "hidden" });
  await player.locator(".classic-level-head h2").filter({ hasText: "第一关" }).waitFor();

  // Level selection round-trips to the editor, so the next snapshot keeps the same level.
  await page.getByTestId("classic-tab-levels").click();
  await page.getByTestId("classic-level-form").waitFor({ state: "visible" });
  await toggle.click();
  await toc.waitFor({ state: "visible" });
  await player.getByTestId("classic-level-l02").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-level-title"]')?.value === "第二关");
  await toggle.click();
  await toc.waitFor({ state: "visible" });
  await player.getByTestId("classic-level-l01").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-level-title"]')?.value === "第一关");
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });

  // Finish the event-flow preview, then run the authored template inside the real judge panel.
  const skipButton = player.getByTestId("classic-dialogue-skip");
  await skipButton.waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const doc = document.querySelector('[data-testid="classic-preview-frame"]')?.contentDocument;
    return doc?.querySelector('.classic-dialogue-frame')?.getAttribute('data-phase') === 'ready'
      && !doc?.querySelector('[data-testid="classic-dialogue-skip"]')?.disabled;
  });
  await skipButton.click();
  await frame.waitFor({ state: "detached" });
  assert.equal(await player.locator(".classic-editor-overlay").count(), 0,
    "桌面端 iframe 预览虽为窄栏，也不应显示移动端只读遮罩");
  await player.locator(".classic-editor-wrap .monaco-editor").waitFor({ state: "visible" });
  const classicEditorHeight = await player.locator(".classic-editor-wrap .code-editor").evaluate((node) => node.getBoundingClientRect().height);
  assert.ok(classicEditorHeight >= 200, `classic 代码编辑器应有可见高度，实际 ${classicEditorHeight}px`);
  await player.getByTestId("classic-run").click();
  await player.locator(".judge-panel .cases").waitFor({ state: "visible" });
  await player.getByTestId("classic-testcases").waitFor({ state: "visible" });
  assert.match(await player.getByTestId("classic-testcases").innerText(), /样例/);
  assert.match(await player.locator(".judge-panel").innerText(), /hello/);

  await toggle.click();
  await toc.waitFor({ state: "visible" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await toc.waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "Escape should collapse contents inside the player");

  await page.setViewportSize({ width: 1024, height: 768 });
  await player.getByTestId("classic-toc-toggle").click();
  // The drawer slides open; measure after the transition settles.
  await toc.waitFor({ state: "visible" });
  // The drawer slides open; measure after the transition settles.
  await page.waitForTimeout(300);
  const layout = await toc.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return {
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      tocOverflow: node.scrollWidth > node.clientWidth + 1,
      contained: box.left >= 0 && box.right <= window.innerWidth + 1,
    };
  });
  assert.deepEqual(layout, { pageOverflow: false, tocOverflow: false, contained: true });

  await page.getByTestId("classic-media-import").click();
  const modal = page.getByTestId("classic-media-upload-dialog");
  await modal.waitFor({ state: "visible" });
  const modalLayout = await modal.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      portaled: node.parentElement?.parentElement === document.body,
      contained: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
    };
  });
  assert.deepEqual(modalLayout, { portaled: true, contained: true }, "modal dialogs should render above panes without clipping");
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "visible" });
  await page.locator('[data-testid="classic-media-upload-dialog"] .section-heading button').click();
  await modal.waitFor({ state: "detached" });

  assert.deepEqual(errors, []);
  console.log("PASS classic 学生预览：真实 iframe player、postMessage 实时更新、无头像 mid-top 固定对话、真实目录翻关、iframe 内运行模板与窄屏无溢出");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
