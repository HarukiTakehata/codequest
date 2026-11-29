#!/usr/bin/env node
// 学习端显式路由真实 Chromium 验收：静态产物 + 同源 API mock，覆盖深链接、前进/后退与登录回跳。
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "apps/web/dist");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm", ".gz": "application/gzip", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".ttf": "font/ttf",
};

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    const candidate = resolve(dist, `.${pathname}`);
    if (!candidate.startsWith(`${dist}/`) && candidate !== dist) {
      res.writeHead(403).end();
      return;
    }
    let file = candidate;
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    } catch {
      if (extname(pathname)) {
        res.writeHead(404).end();
        return;
      }
      file = resolve(dist, "index.html");
    }
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] ?? "application/octet-stream",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    }).end(body);
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
});

await new Promise((done, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", done);
});
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
const user = {
  id: "usr_learner", username: "learner", email: "learner@example.test",
  display_name: "学习者", role: "student", must_change_password: false,
};
const course = {
  id: "demo", slug: "demo", title: "路由验收课程", summary: "验证课程深链接",
  langs: ["javascript"], difficulty: "beginner", version: 1, kind: "rpgjs",
};
const classicCourse = {
  id: "classic-demo", slug: "classic-demo", title: "经典验收课程", summary: "验证经典学习页",
  langs: ["javascript"], difficulty: "beginner", version: 1, kind: "classic",
};
const classicState = { revision: 1, completed: false, attempts: 0 };
const state = {
  authenticated: false, packRequests: 0, progressRequests: 0,
  passwordRequests: 0, forgotRequests: 0, resetRequests: 0, needsSetup: false,
};
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const unauthorized = () => json({ error: { code: "UNAUTHENTICATED", message: "请先登录" } }, 401);

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.C2W_BROWSER ?? process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => localStorage.setItem("codequest-locale", "zh"));
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(String(error)));

  // 未登录静态文档：首页、深链接、本地搜索、深色对比度、英文与 600px 布局。
  let docsApiRequests = 0;
  const countDocsApiRequest = (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/")) docsApiRequests += 1;
  };
  page.on("request", countDocsApiRequest);
  const docsResponse = await page.goto(`${origin}/docs`, { waitUntil: "domcontentloaded" });
  assert.equal(docsResponse.status(), 200);
  await page.getByRole("heading", { name: /CodeQuest 使用文档/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/docs", "未登录文档不应跳到登录页");
  assert.equal(await page.locator("#__docusaurus").count(), 1, "应由 Docusaurus 渲染文档");
  assert.equal(docsApiRequests, 0, "静态文档不应请求学习端 API");

  await page.goto(`${origin}/docs/guide/start/`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "快速开始", exact: true }).waitFor();
  assert.ok(await page.locator(".theme-doc-sidebar-container .menu__link").count() >= 10, "目录应覆盖主要章节");
  await page.keyboard.press("Control+k");
  const search = page.locator(".navbar__search-input");
  await search.waitFor({ state: "visible" });
  assert.equal(await search.evaluate((node) => node === document.activeElement), true, "Ctrl+K 应聚焦本地搜索");
  console.log("PASS /docs 未登录静态直达、指南目录与本地搜索快捷键，且无 API 请求");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('html[data-theme="dark"]').waitFor();
  const contrast = await page.evaluate(() => {
    const rgb = (value) => value.match(/\d+/g).slice(0, 3).map(Number);
    const luminance = (channels) => channels.map((value) => {
      const scaled = value / 255;
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const paragraph = document.querySelector(".theme-doc-markdown p");
    const style = getComputedStyle(paragraph);
    let panel = paragraph;
    let background = "rgba(0, 0, 0, 0)";
    while (panel && background === "rgba(0, 0, 0, 0)") {
      background = getComputedStyle(panel).backgroundColor;
      panel = panel.parentElement;
    }
    const text = luminance(rgb(style.color));
    const surface = luminance(rgb(background));
    return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
  });
  assert.ok(contrast >= 4.5, `深色文档正文对比度 ${contrast.toFixed(2)} 应 ≥ 4.5`);
  console.log(`PASS /docs 深色模式正文对比度 ${contrast.toFixed(2)}:1`);

  await page.setViewportSize({ width: 600, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const deepResponse = await page.goto(`${origin}/docs/editor/map`, { waitUntil: "domcontentloaded" });
  assert.equal(deepResponse.status(), 200);
  await page.getByRole("heading", { name: "地图与图层", exact: true }).waitFor();
  const docOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(docOverflow.scrollWidth <= docOverflow.clientWidth + 1,
    `600px 文档不应横向滚动：${docOverflow.scrollWidth} > ${docOverflow.clientWidth}`);
  const refresh = await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(refresh.status(), 200);
  await page.getByRole("heading", { name: "地图与图层", exact: true }).waitFor();
  console.log("PASS /docs/editor/map 600px 无横向滚动且未登录刷新仍 200");

  const englishResponse = await page.goto(`${origin}/docs/en/editor/map/`, { waitUntil: "domcontentloaded" });
  assert.equal(englishResponse.status(), 200);
  await page.getByRole("heading", { name: "Maps and layers", exact: true }).waitFor();
  console.log("PASS 英文第二语言深链接 /docs/en/editor/map/ 可访问");
  page.off("request", countDocsApiRequest);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 900 });

  const assertFreeLayout = async (width) => {
    await page.setViewportSize({ width, height: 900 });
    await page.locator(".editor-wrap-large").waitFor();
    await page.locator(".free-cases").waitFor();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
    const layout = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const grid = rect(".free-grid");
      const editor = rect(".editor-wrap-large");
      const cases = document.querySelector(".free-cases");
      const casesRect = cases.getBoundingClientRect();
      const list = document.querySelector(".case-list");
      const cards = [...list.querySelectorAll(".case-card")].map((card) => {
        const r = card.getBoundingClientRect();
        return { top: r.top, left: r.left, width: r.width };
      });
      return {
        gridWidth: grid.width,
        editorWidth: editor.width,
        editorBottom: editor.bottom,
        casesTop: casesRect.top,
        casesLeft: casesRect.left,
        gridLeft: grid.left,
        casesWidth: casesRect.width,
        borderTop: parseFloat(getComputedStyle(cases).borderTopWidth),
        borderLeft: parseFloat(getComputedStyle(cases).borderLeftWidth),
        listColumns: getComputedStyle(list).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length,
        cards,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    });
    assert.ok(layout.editorWidth >= layout.gridWidth * 0.95,
      `${width}px 编辑器宽度 ${layout.editorWidth} 应 ≥ 容器 ${layout.gridWidth} 的 95%`);
    assert.ok(layout.casesTop > layout.editorBottom,
      `${width}px 测试点区域 ${layout.casesTop} 应位于编辑器 ${layout.editorBottom} 下方`);
    assert.equal(layout.casesLeft, layout.gridLeft, `${width}px 测试点区域应与编辑器同列左对齐`);
    assert.ok(Math.abs(layout.casesWidth - layout.gridWidth) < 1, `${width}px 测试点区域应全宽`);
    assert.ok(layout.borderTop > 0 && layout.borderLeft === 0, `${width}px 测试点区域应只有顶部边框`);
    assert.ok(layout.scrollWidth <= layout.clientWidth + 1,
      `${width}px 不应横向滚动：${layout.scrollWidth} > ${layout.clientWidth}`);
    if (width >= 1280) {
      assert.ok(layout.listColumns >= 2, `${width}px 测试点应为多列网格，实际 ${layout.listColumns} 列`);
      assert.ok(layout.cards.length >= 2, `${width}px 应至少有两张卡片用于布局断言`);
      const tops = new Set(layout.cards.map((c) => Math.round(c.top)));
      const lefts = new Set(layout.cards.map((c) => Math.round(c.left)));
      assert.ok(tops.size >= 1 && lefts.size >= 2, `${width}px 应有同排不同列卡片：tops=${[...tops]} lefts=${[...lefts]}`);
      for (const card of layout.cards) {
        assert.ok(card.width >= 280 && card.width <= 520, `${width}px 卡片宽度 ${card.width} 应在 280-520`);
      }
    } else if (width <= 600) {
      assert.equal(layout.listColumns, 1, `${width}px 测试点应保持单列`);
      const lefts = new Set(layout.cards.map((c) => Math.round(c.left)));
      assert.ok(lefts.size <= 1, `${width}px 单列卡片 left 应相同：${[...lefts]}`);
    } else {
      assert.ok(layout.listColumns >= 1 && layout.listColumns <= 2, `${width}px 中间宽度应 1-2 列，实际 ${layout.listColumns}`);
    }
    console.log(`PASS 自由模式卡片布局 ${width}px：列=${layout.listColumns}，卡片=${layout.cards.map((c) => `${Math.round(c.width)}w@${Math.round(c.left)},${Math.round(c.top)}`).join(" | ")}，滚动宽 ${layout.scrollWidth}/${layout.clientWidth}`);
  };

  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const body = () => { try { return req.postDataJSON(); } catch { return {}; } };
    let result;

    if (path === "/api/v1/setup/status") result = json({ needs_setup: state.needsSetup, instance_name: "路由验收实例", admin_url: "/admin/" });
    else if (path === "/api/v1/me") result = state.authenticated ? json({ user }) : unauthorized();
    else if (path === "/api/v1/auth/login" && method === "POST") {
      state.authenticated = true;
      result = json({ user });
    } else if (path === "/api/v1/auth/password" && method === "POST") {
      state.passwordRequests += 1;
      const credentials = body();
      result = credentials.current_password === "learner-password-123"
        ? json({ ok: true, reauth_required: true })
        : json({ error: { code: "CURRENT_PASSWORD_INCORRECT", message: "当前密码不正确" } }, 401);
      if (result.status === 200) state.authenticated = false;
    } else if (path === "/api/v1/auth/forgot-password" && method === "POST") {
      state.forgotRequests += 1;
      result = json({ ok: true });
    } else if (path === "/api/v1/auth/reset-password" && method === "POST") {
      state.resetRequests += 1;
      const credentials = body();
      result = credentials.token === "valid-reset-token" && String(credentials.new_password).length >= 10
        ? json({ ok: true })
        : json({ error: { code: "INVALID_RESET_TOKEN", message: "重置链接无效、已过期或已使用" } }, 400);
    } else if (path === "/api/v1/auth/logout" && method === "POST") {
      state.authenticated = false;
      result = json({ ok: true });
    } else if (path === "/api/v1/courses") result = state.authenticated ? json({ courses: [course, classicCourse] }) : unauthorized();
    else if (path === "/api/v1/courses/classic-demo/classic") {
      result = state.authenticated ? json({
        course: classicCourse,
        chapters: [{ id: "ch1", title: "第一章", summary: "", levelIds: ["l1", "l2"], completed: classicState.completed ? 1 : 0, total: 2 }],
        levels: [
          { id: "l1", chapterId: "ch1", order: 1, title: "Hello", summary: "", objective: "输出 hello", lang: "javascript", rewardPoints: 10, status: classicState.completed ? "completed" : "in_progress", attemptCount: classicState.attempts, bestScore: classicState.completed ? 100 : undefined, introDialogueId: "d1", outroDialogueId: "d2" },
          { id: "l2", chapterId: "ch1", order: 2, title: "Locked", summary: "", objective: "下一关", lang: "javascript", rewardPoints: 10, status: classicState.completed ? "in_progress" : "locked", attemptCount: 0, unlockReason: "previous_level" },
        ],
        progress: { revision: classicState.revision, currentLevelId: classicState.completed ? "l2" : "l1", completed: classicState.completed ? 1 : 0, total: 2, points: classicState.completed ? 10 : 0, variables: { greeted: classicState.completed } },
      }) : unauthorized();
    } else if (path === "/api/v1/courses/classic-demo/classic/levels/l1") {
      result = state.authenticated ? json({
        courseVersion: "1.0.0", revision: classicState.revision,
        level: { id: "l1", chapterId: "ch1", order: 1, title: "Hello", summary: "", objective: "输出 hello", lang: "javascript", rewardPoints: 10, status: "in_progress", attemptCount: classicState.attempts },
        challenge: { id: "ch_l1", title: "Hello", description: "输出 hello", lang: "javascript", mode: "code", template: "console.log('hi')\n", goals: [], requireAllGoals: false, presetFiles: {} },
        publicJudge: { id: "j1", cases: [{ id: "c1", name: "case 1", stdin: "", expected: "hello\n", mode: "eol" }] },
        dialogues: {
          intro: { id: "d1", title: "Intro", startNodeId: "n1", speakers: [{ id: "m", name: "导师" }], typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 0 }, nodes: [{ id: "n1", type: "line", speakerId: "m", text: "开始吧", next: "n2" }, { id: "n2", type: "end" }] },
          outro: { id: "d2", title: "Outro", startNodeId: "n1", speakers: [{ id: "m", name: "导师" }], typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 0 }, nodes: [{ id: "n1", type: "line", speakerId: "m", text: "完成", next: "n2" }, { id: "n2", type: "end" }] },
        },
        variables: { greeted: classicState.completed },
      }) : unauthorized();
    } else if (path === "/api/v1/courses/classic-demo/classic/levels/l2") {
      result = state.authenticated ? json({ error: { code: "LEVEL_LOCKED", message: "locked" } }, 403) : unauthorized();
    } else if (path === "/api/v1/courses/classic-demo/classic/levels/l1/attempt" && method === "POST") {
      classicState.attempts += 1;
      classicState.revision += 1;
      classicState.completed = true;
      result = state.authenticated ? json({ verdict: { attemptId: body().attemptId, passed: true, score: 100, results: [{ caseId: "c1", visibility: "public", passed: true, reason: "ok", expected: "hello\n", actual: "hello\n" }, { caseId: "h1", visibility: "sealed", passed: true, reason: "ok" }], completionId: "comp-1", outroDialogueId: "d2", createdAt: "2026-11-29T00:00:00.000Z", progress: { revision: classicState.revision, currentLevelId: "l2", completed: 1, total: 2, points: 10, variables: { greeted: true } } } }) : unauthorized();
    } else if (path === "/api/v1/courses/classic-demo/classic/levels/l1/complete" && method === "POST") {
      classicState.revision += 1;
      result = state.authenticated ? json({ completion: { completionId: body().completionId, levelId: "l1", completedAt: "2026-11-29T00:00:01.000Z" }, progress: { revision: classicState.revision, currentLevelId: "l2", completed: 1, total: 2, points: 10, variables: { greeted: true } } }) : unauthorized();
    }
    else if (path === "/api/v1/courses/demo/pack") {
      state.packRequests += 1;
      result = state.authenticated ? json({ pack: {
        "project.json": JSON.stringify({
          editorSchema: 1, id: "demo-routes", slug: "demo", title: "路由验收课程", summary: "验证课程深链接",
          langs: ["zh-CN"], difficulty: "beginner", version: "0.1.0",
          engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
          start: { mapId: "map-demo", spawn: { x: 1, y: 1 }, spawnDirection: "down" },
          maps: [{ id: "map-demo", name: "Deep link restored", file: "maps/map-demo.tmx", width: 5, height: 5 }],
          tilesets: [],
          createdAt: "2026-11-28T00:00:00.000Z", updatedAt: "2026-11-28T00:00:00.000Z",
        }),
        "maps/map-demo.tmx": `<?xml version="1.0" encoding="UTF-8"?>
<map version="1.10" orientation="orthogonal" width="5" height="5" tilewidth="16" tileheight="16">
 <layer id="1" name="ground" width="5" height="5"><data encoding="csv">${Array(25).fill(0).join(",")}</data></layer>
</map>
`,
      } }) : unauthorized();
    } else if (path === "/api/v1/progress/demo") {
      state.progressRequests += 1;
      result = state.authenticated ? json({ progress: {} }) : unauthorized();
    } else if (path === "/api/v1/freeform/javascript") {
      result = state.authenticated ? json({ draft: {
        lang: "javascript", code: "", stdin: "",
        testcases: [
          { id: "t1", name: "样例 1", stdin: "", expected: "hello\n", mode: "eol" },
          { id: "t2", name: "样例 2", stdin: "1\n", expected: "1\n", mode: "eol" },
        ],
        updated_at: "2026-11-28T00:00:00.000Z",
      } }) : unauthorized();
    } else result = json({ error: { code: "NOT_FOUND", message: "not found" } }, 404);

    await route.fulfill(result);
  });
  await context.route("**/runtime/**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"runtime unavailable in route test"}' }));

  await page.goto(`${origin}/free`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.locator("#login-identifier").fill(user.username);
  await page.locator('input[type="password"]').fill("learner-password-123");
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByRole("heading", { name: /自由模式/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/free");
  assert.match(await page.title(), /自由模式/);
  console.log("PASS 未登录深链接门禁与登录后返回原目标页");

  await assertFreeLayout(1280);
  await assertFreeLayout(960);
  await assertFreeLayout(600);
  await page.setViewportSize({ width: 1280, height: 900 });
  console.log("PASS 自由模式编辑器加宽、测试点卡片网格且 1280/960/600 无横向滚动");

  await page.getByRole("button", { name: "课程库", exact: true }).click();
  await page.getByRole("heading", { name: /欢迎回来，学习者/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses");
  await page.goBack();
  await page.getByRole("heading", { name: /自由模式/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/free");
  await page.goForward();
  await page.getByRole("heading", { name: /欢迎回来，学习者/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses");
  console.log("PASS 页面切换同步 URL 且浏览器前进/后退恢复视图");

  await page.getByRole("link", { name: /路由验收课程/ }).click();
  await page.getByRole("heading", { name: "Deep link restored", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses/demo");
  const firstPackRequests = state.packRequests;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Deep link restored", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses/demo");
  assert.ok(state.packRequests > firstPackRequests);
  assert.equal(state.progressRequests, 0, "只读课程预览不应再请求进度接口");
  console.log("PASS 课程深链接刷新后重新拉取课程包（只读预览不请求进度）");

  await page.goto(`${origin}/courses/classic-demo?level=l1`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "经典验收课程", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses/classic-demo");
  assert.equal(new URL(page.url()).searchParams.get("level"), "l1");
  await page.getByTestId("tour-replay").waitFor();
  await page.locator(".driver-popover, .driver-overlay").first().waitFor({ timeout: 3000 }).catch(() => {});
  const hasTour = await page.locator(".driver-popover").count();
  if (hasTour > 0) {
    await page.locator(".driver-tour-noshow, .driver-popover-close-btn").first().click({ timeout: 2000 }).catch(() => {});
  }
  await page.getByRole("heading", { name: "Intro", exact: true }).waitFor();
  await page.getByRole("button", { name: "跳过", exact: true }).first().click();
  await page.getByTestId("classic-submit").waitFor();
  const attemptResp = page.waitForResponse((r) => r.url().includes("/classic/levels/l1/attempt") && r.request().method() === "POST", { timeout: 45000 });
  await page.getByTestId("classic-submit").click();
  await attemptResp;
  await page.getByRole("heading", { name: "Outro", exact: true }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "跳过", exact: true }).first().click();
  await page.getByText(/已完成/).first().waitFor({ timeout: 5000 }).catch(() => {});
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "经典验收课程", exact: true }).waitFor();
  assert.equal(await page.locator(".driver-popover").count(), 0, "不再显示引导后刷新不应自动弹出");
  await page.setViewportSize({ width: 600, height: 900 });
  await page.evaluate(() => localStorage.removeItem("codequest-tour-classic-v1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "经典验收课程", exact: true }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".driver-popover").count(), 0, "600px 不应自动弹出引导");
  const classicOverflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  assert.ok(classicOverflow.scrollWidth <= classicOverflow.clientWidth + 1, `600px classic 不应横向滚动：${classicOverflow.scrollWidth}>${classicOverflow.clientWidth}`);
  await page.setViewportSize({ width: 1280, height: 900 });
  console.log("PASS 经典课程深链接、对话推进、提交判题、引导跳过/不重复/600px 不自动弹出");

  await page.goto(`${origin}/container`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /Container Shell/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/container");
  await page.goto(`${origin}/missing-page`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "页面不存在", exact: true }).waitFor();
  await page.getByRole("link", { name: "课程库", exact: true }).click();
  await page.getByRole("heading", { name: /欢迎回来，学习者/ }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses");
  console.log("PASS Container Shell 深链接与学习端 404 返回课程页");

  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.goto(`${origin}/courses/demo`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.locator("#login-identifier").fill(user.username);
  await page.locator('input[type="password"]').fill("learner-password-123");
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByRole("heading", { name: "Deep link restored", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/courses/demo");
  assert.deepEqual(browserErrors, []);
  console.log("PASS 登出 URL、课程深链接登录回跳与无浏览器运行时错误");

  // 学习者自助改密：调用后端改密接口，成功后撤销会话并要求重新登录。
  await page.goto(`${origin}/courses`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "账号信息" }).click();
  await page.getByRole("dialog").waitFor();
  await page.locator("#profile-current-password").fill("learner-password-123");
  await page.locator("#profile-new-password").fill("learner-password-123");
  await page.locator("#profile-confirm-password").fill("learner-password-123");
  await page.getByRole("button", { name: "更新密码" }).click();
  await page.getByText("新密码不能与当前密码相同。").waitFor();
  assert.equal(state.passwordRequests, 0, "前端校验失败不应调用改密接口");
  await page.locator("#profile-current-password").fill("wrong-password-123");
  await page.locator("#profile-new-password").fill("new-learner-password-456");
  await page.locator("#profile-confirm-password").fill("new-learner-password-456");
  await page.getByRole("button", { name: "更新密码" }).click();
  await page.getByText("当前密码不正确。").waitFor();
  assert.equal(state.passwordRequests, 1, "错误当前密码应提示且不撤销会话");
  assert.equal(state.authenticated, true);
  await page.locator("#profile-current-password").fill("learner-password-123");
  await page.getByRole("button", { name: "更新密码" }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  assert.equal(state.passwordRequests, 2);
  assert.equal(state.authenticated, false, "改密后旧会话应立即失效");
  assert.match(await page.locator(".form-message.is-success").first().innerText(), /密码已更新/);
  console.log("PASS 个人资料自助改密、会话失效并提示重新登录");

  // 忘记密码：登录页入口、统一成功提示、未登录深链接与初始化门禁提示。
  await page.getByRole("link", { name: "忘记密码？" }).click();
  assert.equal(new URL(page.url()).pathname, "/forgot");
  await page.locator("#forgot-email").fill("learner@example.test");
  await page.getByRole("button", { name: "发送重置链接" }).click();
  await page.getByText("如果账号存在，重置邮件已发送，请查看收件箱。").waitFor();
  assert.equal(state.forgotRequests, 1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "忘记密码？", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/forgot");
  await page.setViewportSize({ width: 600, height: 900 });
  const forgotOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(forgotOverflow.scrollWidth <= forgotOverflow.clientWidth + 1,
    `600px /forgot 不应横向滚动：${forgotOverflow.scrollWidth}>${forgotOverflow.clientWidth}`);
  await page.setViewportSize({ width: 1280, height: 900 });
  state.needsSetup = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("此实例尚未初始化，请先完成初始化再申请重置密码。").waitFor();
  assert.equal(new URL(page.url()).pathname, "/forgot", "未初始化时不应强制跳到 /setup");
  state.needsSetup = false;
  console.log("PASS /forgot 公开直达、统一提示与未初始化门禁提示");

  // 重置密码：缺 token、无效 token、移动端/深色与成功跳登录。
  await page.goto(`${origin}/reset`, { waitUntil: "domcontentloaded" });
  await page.getByText("重置链接不完整或无效，请重新申请。").waitFor();
  assert.equal(await page.getByRole("button", { name: "重置密码" }).isDisabled(), true);
  await page.goto(`${origin}/reset?token=bad-token`, { waitUntil: "domcontentloaded" });
  await page.locator("#reset-new-password").fill("new-learner-password-456");
  await page.locator("#reset-confirm-password").fill("new-learner-password-456");
  await page.getByRole("button", { name: "重置密码" }).click();
  await page.getByText("重置链接无效、已过期或已使用。").waitFor();
  assert.equal(state.resetRequests, 1);

  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto(`${origin}/reset?token=valid-reset-token`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "重置密码", exact: true }).waitFor();
  const resetLayout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
  }));
  assert.ok(resetLayout.scrollWidth <= resetLayout.clientWidth + 1, `600px /reset 不应横向滚动：${resetLayout.scrollWidth}>${resetLayout.clientWidth}`);
  assert.equal(resetLayout.colorScheme, "dark");
  await page.locator("#reset-new-password").fill("new-learner-password-789");
  await page.locator("#reset-confirm-password").fill("new-learner-password-789");
  await page.getByRole("button", { name: "重置密码" }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  assert.equal(new URL(page.url()).search, "");
  assert.equal(state.resetRequests, 2);
  assert.match(await page.locator(".form-message.is-success").first().innerText(), /密码已重置/);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("valid-reset-token")), false);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  assert.deepEqual(browserErrors, []);
  console.log("PASS /reset 缺 token/无效 token 提示、600px 深色无横向滚动、成功后跳登录");
  console.log("LEARNER_ROUTES_E2E_PASS");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
