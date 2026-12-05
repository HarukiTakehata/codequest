#!/usr/bin/env node
// classic 编辑器 Chromium 验收：加载 /editor/ 嵌入产物，覆盖课程/关卡/对话编辑、
// 自动保存与刷新恢复、导入导出、语言/主题切换、真实 classic 播放器预览与窄屏布局。
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "apps/web/dist");
const editorDist = resolve(dist, "editor");
const editorIndex = resolve(editorDist, "index.html");
const webIndex = resolve(dist, "index.html");
const classicDemoDir = resolve(root, "courses/classic-demo");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".gz": "application/gzip",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Classic course pack used for "open a published course" and publish requests. */
async function readClassicDemoFiles() {
  const files = {};
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      // Sealed judges never leave the server; the editor detail endpoint filters them too.
      if (!prefix && entry.name === "sealed") continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(resolve(dir, entry.name), rel);
      else files[rel] = await readFile(resolve(dir, entry.name), "utf8");
    }
  }
  await walk(classicDemoDir, "");
  return files;
}

try {
  assert((await stat(editorIndex)).isFile(), "缺少 apps/web/dist/editor/index.html");
  assert((await stat(webIndex)).isFile(), "缺少 apps/web/dist/index.html（classic 预览 iframe 需要学习端产物）");
} catch (error) {
  console.error("请先运行 npm run build:editor。", error instanceof Error ? error.message : error);
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    const workerAsset = /^\/(?:editor\/)?assets\/[^/]*worker[^/]*\.js$/.test(pathname);
    const contentSecurityPolicy = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline'`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join("; ");
    if (pathname === "/editor") {
      res.writeHead(302, { Location: "/editor/" }).end();
      return;
    }
    const isEditor = pathname.startsWith("/editor/");
    const base = isEditor ? editorDist : dist;
    const relative = isEditor
      ? pathname.slice("/editor/".length)
      : pathname.replace(/^\/+/, "");
    const candidate = resolve(base, relative || "index.html");
    if (!candidate.startsWith(`${base}/`)) {
      res.writeHead(403).end();
      return;
    }
    let file = candidate;
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    } catch {
      if (extname(pathname)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("asset missing");
        return;
      }
      file = isEditor ? editorIndex : webIndex;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] ?? "application/octet-stream",
      "Cache-Control": workerAsset || file.endsWith(".html") ? "no-cache" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...(pathname.startsWith("/editor/") ? {
        "X-Frame-Options": "DENY",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      } : {}),
      "Content-Security-Policy": contentSecurityPolicy,
    }).end(body);
  } catch (error) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" }).end(String(error));
  }
});
await new Promise((done, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", done);
});
const origin = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  const classicDemoFiles = await readClassicDemoFiles();
  browser = await chromium.launch({
    executablePath: process.env.C2W_BROWSER ?? process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  // The static harness must not install the runtime service worker or fetch webfonts from the network.
  await context.addInitScript(() => {
    try {
      if (navigator.serviceWorker) Object.defineProperty(navigator.serviceWorker, "register", { value: () => Promise.resolve({}) });
    } catch { /* ignore locked-down browsers */ }
  });
  await context.route("https://fonts.googleapis.com/**", (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: "" }));
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let publishedPack = null;
  let courseDeleted = false;
  const deleteCalls = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.route("**/api/v1/editor/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === "GET" && path === "/api/v1/editor/courses") {
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ courses: courseDeleted ? [] : [{
          id: "classic-demo", slug: "classic-demo", title: "第一行代码：JavaScript 四关挑战",
          version: "3", updatedAt: "2026-12-01T00:00:00.000Z", canEdit: true,
          status: "published", kind: "classic",
        }] }),
      });
      return;
    }
    if (method === "GET" && path === "/api/v1/editor/courses/classic-demo") {
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          course: {
            id: "classic-demo", slug: "classic-demo", title: "第一行代码：JavaScript 四关挑战",
            version: "3", updatedAt: "2026-12-01T00:00:00.000Z", canEdit: true,
            status: "published", kind: "classic",
          },
          contentFiles: classicDemoFiles,
          media: [],
        }),
      });
      return;
    }
    if (method === "DELETE" && path === "/api/v1/editor/courses/classic-demo") {
      deleteCalls.push(path);
      courseDeleted = true;
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ deleted: true, courseId: "classic-demo" }),
      });
      return;
    }
    if (method === "POST" && path === "/api/v1/editor/media") {
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ mediaId: "intro", path: "sounds/intro.wav", sha256: "a".repeat(64), size: 44 }),
      });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND" } }) });
  });
  // The learner preview probes audio candidates for a voice media-id; return a valid silent WAV
  // so local-draft drag/drop tests do not rely on published course file routes.
  const silentWav = (() => {
    const dataSize = 800;
    const wav = Buffer.alloc(44 + dataSize);
    wav.write("RIFF", 0, "ascii");
    wav.writeUInt32LE(36 + dataSize, 4);
    wav.write("WAVE", 8, "ascii");
    wav.write("fmt ", 12, "ascii");
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write("data", 36, "ascii");
    wav.writeUInt32LE(dataSize, 40);
    wav.fill(128, 44);
    return wav;
  })();
  await page.route("**/api/v1/courses/**/files/**", (route) => route.fulfill({
    status: 200, contentType: "audio/wav", body: silentWav,
  }));
  await page.route("**/api/v1/admin/courses", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fulfill({ status: 405, contentType: "application/json", body: JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED" } }) });
      return;
    }
    publishedPack = request.postDataJSON()?.pack ?? null;
    const meta = JSON.parse(publishedPack?.["classic/course.json"] ?? "{}");
    await route.fulfill({
      status: 201, contentType: "application/json",
      body: JSON.stringify({ course: { id: meta.id, slug: meta.slug, title: meta.title, version: 2 } }),
    });
  });

  async function waitSaved() {
    await page.locator(".save-state.is-saved").waitFor({ timeout: 8000 });
  }
  async function exportManifest() {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-classic").click(),
    ]);
    const path = await download.path();
    assert(path, "download has no local path");
    return JSON.parse(await readFile(path, "utf8"));
  }

  await page.goto(`${origin}/editor/`);
  await page.getByTestId("classic-workspace").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.title === "CodeQuest · 课程编辑器");
  assert.equal(await page.locator(".editor-app").getAttribute("class"), "editor-app is-classic");
  assert.match(await page.locator(".brand-subtitle").innerText(), /经典按关课程/);
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), "经典按关课程");
  await page.getByTestId("classic-level-l_intro").waitFor({ state: "visible" });
  await page.getByTestId("classic-dialogue-d01_intro").waitFor({ state: "visible" });
  console.log("PASS /editor/ 默认进入 classic 工作区");

  // 素材浏览器：上传后可编辑/重命名、拖拽填充语音 media-id，并删除素材与许可。
  const pixelPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await page.getByTestId("classic-media-import").click();
  await page.getByTestId("classic-media-upload-dialog").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-file").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: pixelPng });
  await page.getByTestId("classic-media-upload-submit").click();
  await page.getByTestId("classic-media-upload-success").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-upload-dialog").getByRole("button", { name: "关闭" }).first().click();
  await page.getByTestId("classic-media-upload-dialog").waitFor({ state: "detached" });

  await page.getByTestId("classic-media-edit-media/pixel.png").click();
  await page.getByTestId("classic-media-edit-dialog").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-edit-id").fill("Bad ID");
  await page.getByTestId("classic-media-edit-save").click();
  await page.getByTestId("classic-media-edit-error").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-edit-id").fill("pixel-renamed");
  await page.getByTestId("classic-media-edit-license").selectOption("CC-BY-4.0");
  await page.getByTestId("classic-media-edit-author").fill("E2E Author");
  await page.getByTestId("classic-media-edit-source").fill("https://example.test/pixel");
  await page.getByTestId("classic-media-edit-save").click();
  await page.getByTestId("classic-media-edit-dialog").waitFor({ state: "detached" });
  await page.getByTestId("classic-media-preview-media/pixel-renamed.png").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-preview-media/pixel.png").waitFor({ state: "detached" });

  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-d01_intro").click();
  await page.getByTestId("classic-node-select-n1").click();
  await page.getByTestId("classic-node-voice-n1").waitFor({ state: "visible" });
  await page.getByTestId("classic-media-row-media/pixel-renamed.png").dragTo(page.getByTestId("classic-node-voice-n1"));
  assert.equal(await page.getByTestId("classic-node-voice-n1").inputValue(), "pixel-renamed");
  await waitSaved();
  assert.equal(await page.evaluate(() => {
    const raw = localStorage.getItem("codequest-classic-draft-v1");
    const nodes = raw ? JSON.parse(raw)?.document?.dialogues?.d01_intro?.nodes ?? [] : [];
    return nodes.find((node) => node.id === "n1")?.voiceMediaId;
  }), "pixel-renamed", "dropping an asset should fill the voice media-id");

  const previewFrame = page.frameLocator('[data-testid="classic-preview-frame"]');
  await page.getByTestId("classic-play-node-n1").click();
  const replayVoice = previewFrame.getByTestId("classic-dialogue-replay");
  await replayVoice.waitFor({ state: "visible" });
  assert.equal(await previewFrame.locator(".classic-dialogue-voice").count(), 0);
  assert.equal(await previewFrame.locator(".classic-dialogue-text").filter({ hasText: "pixel-renamed" }).count(), 0);
  await replayVoice.click();

  await page.getByTestId("classic-media-preview-media/pixel-renamed.png").click();
  await page.getByTestId("classic-media-preview-dialog").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-media-preview-image").getAttribute("src") ?? "", /^data:image\/png;base64,/);
  assert.match(await page.getByTestId("classic-media-preview-dialog").innerText(), /media\/pixel-renamed\.png/);
  assert.match(await page.getByTestId("classic-media-preview-dialog").innerText(), /CC-BY-4\.0/);
  await page.getByTestId("classic-media-preview-delete").click();
  await page.getByTestId("classic-media-delete-dialog").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-media-delete-dialog").innerText(), /media\/pixel-renamed\.png/);
  assert.match(await page.getByTestId("classic-media-delete-dialog").innerText(), /pixel-renamed/);
  await page.getByTestId("classic-media-delete-confirm").click();
  await page.getByTestId("classic-media-delete-dialog").waitFor({ state: "detached" });
  await page.getByTestId("classic-media-preview-media/pixel-renamed.png").waitFor({ state: "detached" });
  assert.equal(await page.getByTestId("classic-node-voice-n1").inputValue(), "");
  await waitSaved();
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("codequest-classic-draft-v1");
    const document = raw ? JSON.parse(raw)?.document : null;
    const files = document?.files ?? {};
    const nodes = document?.dialogues?.d01_intro?.nodes ?? [];
    const file = Object.keys(files).some((path) => path === "media/pixel-renamed.png" || path.endsWith("lic-pixel-renamed.json"));
    const voice = nodes.find((node) => node.id === "n1")?.voiceMediaId ?? null;
    return !file && voice === null;
  }, { timeout: 10000 });
  await page.getByTestId("classic-tab-course").click();
  await page.getByTestId("classic-course-title").waitFor({ state: "visible" });
  console.log("PASS classic 素材浏览器：编辑/重命名、拖拽填充语音 media-id、预览与删除");

  // 课程信息与章节编辑。
  await page.getByTestId("classic-course-title").fill("E2E 经典课程");
  await page.getByTestId("classic-course-slug").fill("e2e-classic");
  await page.getByTestId("classic-course-summary").fill("用于 classic 编辑器验收的课程。");
  await page.getByTestId("classic-course-version").fill("1.0.1");
  await page.getByTestId("classic-add-chapter").click();
  await page.getByLabel("章节标题").nth(1).fill("进阶章节");
  assert.equal(await page.getByLabel("章节标题").nth(1).inputValue(), "进阶章节");
  assert.match(await page.locator(".brand-subtitle").innerText(), /E2E 经典课程/);
  console.log("PASS classic 课程信息与章节编辑");

  // 关卡编辑：第一关改标题/目标，新增第二关并绑定挑战与章节。
  await page.getByTestId("classic-tab-levels").click();
  await page.getByTestId("classic-panel-levels").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-form").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-title").fill("第一关：E2E");
  await page.getByTestId("classic-level-objective").fill("用 console.log 输出 hello。");
  await page.getByTestId("classic-challenge-title").fill("输出 hello");
  await page.getByTestId("classic-challenge-description").fill("**目标**：输出 hello。");
  await page.getByTestId("classic-add-level").click();
  await page.getByTestId("classic-level-l01").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-title").fill("第二关：E2E");
  await page.getByTestId("classic-level-chapter").selectOption({ label: "进阶章节" });
  await page.getByTestId("classic-level-objective").fill("完成第二关的挑战。");
  const secondLevelVisible = await page.getByTestId("classic-testcase-visibility-t1").count();
  assert(secondLevelVisible >= 1, "new level should own a challenge with test cases");
  await page.getByTestId("classic-testcase-visibility-t1").selectOption("title");
  console.log("PASS classic 关卡编辑：新增第二关、章节绑定与测试用例可见性");

  // 对话节点编辑：改台词、加节点、删除节点、添加引导。
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-panel-dialogues").waitFor({ state: "visible" });
  await page.getByTestId("classic-dialogue-d01_intro").click();
  await page.getByTestId("classic-node-text-n1").waitFor({ state: "visible" });
  await page.getByTestId("classic-node-text-n1").fill("你好，classic E2E");
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /n1.*n2/s);
  await page.getByTestId("classic-add-node-line").click();
  await page.getByTestId("classic-node-select-n01").waitFor({ state: "visible" });
  await page.getByTestId("classic-node-text-n01").fill("新增的中间台词");
  const player = page.frameLocator('[data-testid="classic-preview-frame"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-student-preview"]')?.getAttribute("data-status") === "ready");
  await page.getByTestId("classic-play-node-n01").click();
  await player.locator(".classic-dialogue-text").filter({ hasText: "新增的中间台词" }).waitFor();
  await page.getByTestId("classic-play-dialogue").click();
  await player.locator(".classic-dialogue-text").filter({ hasText: "你好，classic E2E" }).waitFor();
  console.log("PASS classic 事件流点击节点从该节点执行，工具栏播放回到起始节点");
  await page.getByTestId("classic-remove-node-n01").click();
  await page.getByTestId("classic-delete-node-dialog").waitFor({ state: "visible" });
  await page.getByTestId("classic-delete-node-confirm").click();
  await page.getByTestId("classic-delete-node-dialog").waitFor({ state: "detached" });
  await page.getByTestId("classic-node-select-n01").waitFor({ state: "detached" });
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /n1.*n2/s);
  await page.getByTestId("classic-node-select-n1").click();
  await page.getByTestId("classic-node-text-n1").waitFor({ state: "visible" });
  console.log("PASS classic 对话节点编辑：台词/引导/新增与删除节点");

  // 真实 classic 播放器 iframe：播放当前对话，文本随编辑实时更新。
  await page.getByTestId("classic-play-dialogue").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-student-preview"]')?.getAttribute("data-status") === "ready");
  await player.getByRole("heading", { name: "E2E 经典课程", exact: true }).waitFor();
  await player.locator(".classic-dialogue-text").filter({ hasText: "你好，classic E2E" }).waitFor();
  await page.getByTestId("classic-node-text-n1").fill("你好，classic E2E 更新");
  await player.locator(".classic-dialogue-text").filter({ hasText: "你好，classic E2E 更新" }).waitFor();
  await page.getByTestId("classic-node-text-n1").fill("你好，classic E2E");
  await player.locator(".classic-dialogue-text").filter({ hasText: "你好，classic E2E" }).waitFor();
  const guideTargetOptions = page.getByTestId("classic-node-guide-n1");
  assert.equal(await guideTargetOptions.locator('option[value="dialogue"]').count(), 0, "对话播放器引导目标应已移除");
  assert.equal(await guideTargetOptions.locator('option[value="problem"]').count(), 1, "应提供细化的题目描述目标");
  await guideTargetOptions.selectOption("problem");
  await page.getByTestId("classic-node-guide-title-n1").fill("先读题");
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /GUIDE · problem/);
  await page.getByTestId("classic-play-dialogue").click();
  await player.locator(".driver-popover").waitFor();
  assert.equal(await player.locator(".driver-popover-title").innerText(), "先读题");
  assert.match(await player.locator(".driver-popover-description").innerText(), /你好，classic E2E/);
  assert.match((await player.locator(".driver-active-element").getAttribute("class")) ?? "", /classic-problem/);
  // 活动引导标题连续编辑会持续重发预览文档，driver.js 不应因此失效。
  const activeGuideTitle = page.getByTestId("classic-node-guide-title-n1");
  await activeGuideTitle.fill("");
  await activeGuideTitle.pressSequentially("先读题更新", { delay: 150 });
  await page.waitForTimeout(250);
  await player.locator(".driver-popover").waitFor();
  // 引导激活期间新增一个带引导的节点，预览链必须继续工作而不是整页失效。
  await page.getByTestId("classic-add-node-line").click();
  await page.getByTestId("classic-node-select-n01").waitFor();
  await page.getByTestId("classic-node-text-n01").fill("第二条引导");
  await page.getByTestId("classic-node-guide-n01").selectOption("actions");
  await page.getByTestId("classic-node-guide-title-n01").fill("看操作区");
  await player.locator(".driver-popover-progress-text").filter({ hasText: "1 of 2" }).waitFor();
  await player.locator(".driver-popover-next-btn").click();
  await player.locator(".driver-popover-title").filter({ hasText: "看操作区" }).waitFor();
  assert.equal((await player.locator(".driver-popover-progress-text").innerText()).trim(), "2 of 2");
  await player.locator(".driver-popover-next-btn").click();
  await player.locator(".driver-popover").waitFor({ state: "detached" });
  // 新节点带引导时，从该节点“执行”也必须能正常驱动 driver.js。
  await page.getByTestId("classic-add-node-line").click();
  await page.getByTestId("classic-node-select-n02").waitFor();
  await page.getByTestId("classic-node-text-n02").fill("从节点执行引导");
  await page.getByTestId("classic-node-guide-n02").selectOption("goals");
  await page.getByTestId("classic-node-guide-title-n02").fill("看目标");
  await page.getByTestId("classic-play-node-n02").click();
  await player.locator(".driver-popover-title").filter({ hasText: "看目标" }).waitFor();
  assert.equal((await player.locator(".driver-popover-progress-text").innerText()).trim(), "3 of 3");
  await player.locator(".driver-popover-next-btn").click();
  await player.locator(".driver-popover").waitFor({ state: "detached" });
  console.log("PASS classic 真实播放器 iframe：postMessage 实时更新预览台词，新增引导节点不破坏 driver.js 链");

  // 跳过按钮应退出整个连续引导片段，落到之后的第一句普通台词。
  await page.getByTestId("classic-add-node-line").click();
  await page.getByTestId("classic-node-select-n03").waitFor();
  await page.getByTestId("classic-node-text-n03").fill("引导结束后的普通台词");
  await page.getByTestId("classic-play-dialogue").click();
  await player.locator(".driver-popover").waitFor();
  await player.getByTestId("tour-skip").click();
  await player.locator(".driver-popover").waitFor({ state: "detached" });
  await player.locator(".classic-dialogue-text").filter({ hasText: "引导结束后的普通台词" }).waitFor();
  assert.equal(await player.locator(".classic-dialogue-voice").count(), 0);
  console.log("PASS classic 跳过引导会退出整个连续教程片段");

  // 校验通过后自动保存，刷新后恢复课程/关卡/对话/UI 状态。
  await page.getByTestId("validate").click();
  await page.locator(".issues-panel").waitFor({ state: "visible" });
  assert.match(await page.locator(".issues-panel").innerText(), /未发现问题/);
  assert.equal((await page.locator(".header-count").innerText()).trim(), "0 / 0");
  await page.getByTestId("classic-tab-dialogues").click();
  await waitSaved();
  const savedRecord = await page.evaluate(() => JSON.parse(localStorage.getItem("codequest-classic-draft-v1") ?? "null"));
  assert.equal(savedRecord?.document?.course?.title, "E2E 经典课程");
  assert.equal(savedRecord?.document?.levels?.l01?.title, "第二关：E2E");
  assert.equal(savedRecord?.document?.dialogues?.d01_intro?.nodes?.[0]?.text, "你好，classic E2E");
  await page.reload();
  await page.getByTestId("classic-workspace").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-l_intro").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-l01").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-panel-dialogues").count(), 1, "dialogues tab should be restored");
  await page.getByTestId("classic-node-select-n1").click();
  assert.equal(await page.getByTestId("classic-node-text-n1").inputValue(), "你好，classic E2E");
  await page.getByTestId("classic-tab-course").click();
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), "E2E 经典课程");
  console.log("PASS classic 自动保存与刷新恢复（课程/关卡/对话/UI 页签）");

  // 导出 classic 文件树，导入修改后的课程包，并拒绝非法 JSON。
  const exported = await exportManifest();
  assert.equal(exported.schema, "codequest-classic-pack-1");
  for (const path of [
    "classic/course.json", "classic/levels/l_intro.json", "classic/levels/l01.json",
    "classic/dialogues/d01_intro.json", "challenges/ch_first.json", "challenges/ch_l01.json",
  ]) assert(exported.files[path], `classic export must contain ${path}`);
  assert(!Object.keys(exported.files).some((path) => /^(?:project\.json|maps\/|events\/|tilesets\/|judges\/|sealed\/)/.test(path)),
    "classic export must not contain RPGJS or sealed judge files");
  const exportedCourse = JSON.parse(exported.files["classic/course.json"]);
  assert.equal(exportedCourse.title, "E2E 经典课程");
  assert.deepEqual(exportedCourse.chapters.map((chapter) => chapter.title), ["第一章节", "进阶章节"]);
  const exportedDialogue = JSON.parse(exported.files["classic/dialogues/d01_intro.json"]);
  assert.equal(exportedDialogue.nodes[0].text, "你好，classic E2E");
  assert.equal(exportedDialogue.nodes[0].guide?.target, "problem");

  const imported = structuredClone(exported);
  imported.files["classic/course.json"] = JSON.stringify({
    ...JSON.parse(imported.files["classic/course.json"]),
    title: "导入后的经典课程",
  });
  await page.getByTestId("import-input").setInputFiles({
    name: "e2e.classic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(imported)),
  });
  await page.locator(".notice-success").filter({ hasText: "classic 课程包已导入" }).waitFor();
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), "导入后的经典课程");
  await page.getByTestId("import-input").setInputFiles({
    name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{"),
  });
  await page.locator(".notice-error").filter({ hasText: "导入失败" }).waitFor();
  await page.locator(".notice-error .icon-button").click();
  await page.locator(".notice-error").waitFor({ state: "detached" });
  console.log("PASS classic 导出文件树、导入课程包与非法 JSON 提示");

  // 语言切换：中文 → English → 中文，标题与控件文案同步。
  const languageToggle = page.getByTestId("language-switcher");
  await languageToggle.click();
  await page.getByRole("menuitemradio", { name: "English" }).click();
  await page.getByRole("heading", { name: "CodeQuest · Course Editor", exact: true }).waitFor();
  await page.waitForFunction(() => document.title === "CodeQuest · Course Editor");
  assert.equal((await page.getByTestId("validate").innerText()).trim(), "Validate");
  assert.match(await page.locator(".brand-subtitle").innerText(), /Course: Imported Classic Course|Course: 导入后的经典课程/);
  await languageToggle.click();
  await page.getByRole("menuitemradio", { name: "中文" }).click();
  await page.getByRole("heading", { name: "CodeQuest · 课程编辑器", exact: true }).waitFor();
  assert.equal((await page.getByTestId("validate").innerText()).trim(), "校验");
  console.log("PASS classic 编辑器中英文切换");

  // 主题切换与刷新持久化。
  const themeToggle = page.getByTestId("theme-toggle");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  await themeToggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  assert.equal(await page.evaluate(() => localStorage.getItem("codequest-theme")), "dark");
  assert.equal(await themeToggle.getAttribute("aria-pressed"), "true");
  await page.reload();
  await page.getByTestId("classic-workspace").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "theme must survive reload");
  await page.getByTestId("theme-toggle").click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await page.evaluate(() => localStorage.getItem("codequest-theme")), "light");
  console.log("PASS classic 主题切换与刷新持久化");

  // 新建 classic 课程：保留已有本机草稿，生成新的本地快照。
  const draftsBefore = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("codequest-classic-draft-v2:")).length);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.getByTestId("course-new-classic").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.locator(".notice-success").filter({ hasText: "已新建按关课程" }).waitFor();
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), "新的按关课程");
  await waitSaved();
  await page.waitForFunction((before) =>
    Object.keys(localStorage).filter((key) => key.startsWith("codequest-classic-draft-v2:")).length > before,
  draftsBefore);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.locator('.course-list .course-open[data-testid^="local-draft-"]').nth(1).waitFor({ state: "visible" });
  assert((await page.locator('.course-list .course-open[data-testid^="local-draft-"]').count()) >= 2,
    "creating a classic course must keep the previous local draft");
  console.log("PASS classic 新建课程并保留已有本机草稿");

  // 加载已发布 classic 课程，随后发布并删除。
  await page.getByTestId("course-item-classic-demo").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.locator(".notice-success").filter({ hasText: "已载入按关课程：第一行代码：JavaScript 四关挑战" }).waitFor();
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), "第一行代码：JavaScript 四关挑战");
  await page.getByTestId("classic-level-l01_hello").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-l04_fizzbuzz").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector('[data-testid="classic-student-preview"]')?.getAttribute("data-status") === "ready");
  await player.getByRole("heading", { name: "第一行代码：JavaScript 四关挑战", exact: true }).waitFor();
  await player.locator(".classic-dialogue-text").filter({ hasText: "程序也可以和人说话" }).waitFor();
  console.log("PASS 加载已发布 classic 课程并同步到真实播放器");

  await page.getByTestId("publish").click();
  await page.getByTestId("classic-publish-dialog").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-publish-version").innerText(), /1\.0\.0/);
  await page.getByTestId("classic-publish-start").click();
  await page.getByTestId("classic-publish-success").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-publish-success").innerText(), /classic-demo.*2/);
  assert(publishedPack?.["classic/course.json"], "publish must send classic/course.json");
  assert(publishedPack?.["classic/levels/l01_hello.json"], "publish must send classic levels");
  assert.equal(publishedPack?.["project.json"], undefined, "publish must not send RPGJS project.json");
  await page.getByTestId("classic-publish-close").click();
  await page.getByTestId("classic-publish-dialog").waitFor({ state: "detached" });

  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.getByTestId("course-delete-classic-demo").click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("delete-course-confirm").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  assert.deepEqual(deleteCalls, ["/api/v1/editor/courses/classic-demo"]);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("course-item-classic-demo").count(), 0);
  assert.equal(await page.getByTestId("local-draft-classic:classic-demo").count(), 0);
  await page.getByTestId("course-selector-close").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  console.log("PASS classic 发布原始包与删除已发布课程（同步清理本机草稿）");

  // 恢复示例需要二次确认，取消时不修改课程。
  await page.getByTestId("classic-tab-course").click();
  const beforeResetTitle = await page.getByTestId("classic-course-title").inputValue();
  await page.getByTestId("reset-course").click();
  await page.getByTestId("reset-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("reset-course-dialog").getByRole("button", { name: "取消" }).click();
  await page.getByTestId("reset-course-dialog").waitFor({ state: "detached" });
  assert.equal(await page.getByTestId("classic-course-title").inputValue(), beforeResetTitle);
  await page.getByTestId("reset-course").click();
  await page.getByTestId("reset-course-confirm").click();
  await page.getByTestId("reset-course-dialog").waitFor({ state: "detached" });
  await page.getByTestId("classic-level-l_intro").waitFor({ state: "visible" });
  console.log("PASS classic 恢复示例需要二次确认，取消不修改课程");

  // 窄屏无横向溢出。
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(overflow.scrollWidth <= overflow.clientWidth + 1,
    `editor page overflows horizontally at 390px: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log("PASS classic 编辑器 390px 窄屏无横向溢出");

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("\n")}`);
  assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join("\n")}`);
  console.log("EDITOR_E2E_PASS: /editor classic course/level/dialogue/autosave/export/import/i18n/theme/preview/responsive");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
