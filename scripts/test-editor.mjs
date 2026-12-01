#!/usr/bin/env node
// M6d 最小地图编辑器 Chromium 验收：直接加载 /editor/ 嵌入产物。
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
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** Classic course pack used to exercise "open a published course, then delete it". */
async function readClassicDemoFiles() {
  const base = resolve(root, "courses/classic-demo");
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
  await walk(base, "");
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
    const workerAsset = /^\/(?:editor\/)?assets\/[^/]*worker[^/]*\.js$/.test(pathname);
    const contentSecurityPolicy = workerAsset
      ? "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
    if (pathname === "/editor") {
      res.writeHead(302, { Location: "/editor/" }).end();
      return;
    }
    // The classic preview iframe loads the real learner build from the same origin.
    const previewRoute = pathname === "/preview/classic";
    if (!pathname.startsWith("/editor/") && !previewRoute && !pathname.startsWith("/assets/")) {
      res.writeHead(404).end("not found");
      return;
    }
    const base = pathname.startsWith("/editor/") ? editorDist : dist;
    const relative = pathname.startsWith("/editor/")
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
      file = pathname.startsWith("/editor/") ? editorIndex : webIndex;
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
  browser = await chromium.launch({
    executablePath: process.env.C2W_BROWSER ?? process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const browserErrors = [];
  const evalErrors = [];
  const mediaCspErrors = [];
  const htmlPatternErrors = [];
  const runtimeWorkerResponses = [];
  let externalMediaRequests = 0;
  page.on("pageerror", (error) => browserErrors.push(String(error)));
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "example.test") externalMediaRequests += 1;
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/unsafe-eval|EvalError/.test(message.text())) evalErrors.push(message.text());
    if (/media-src|Refused to load (?:media|the image)/.test(message.text())) mediaCspErrors.push(message.text());
    if (/Pattern attribute value/.test(message.text())) htmlPatternErrors.push(message.text());
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (/^\/(?:editor\/)?assets\/[^/]*worker[^/]*\.js$/.test(url.pathname)) {
      runtimeWorkerResponses.push({ url: response.url(), csp: response.headers()["content-security-policy"] ?? "", cache: response.headers()["cache-control"] ?? "" });
    }
  });

  await page.goto(`${origin}/editor/`);
  await page.getByTestId("editor-mode-switch").waitFor({ state: "visible" });
  const exportButton = page.getByTestId("export-map");
  assert.equal(await exportButton.getAttribute("title"), "导出 JSON", "export button should use an action label");
  assert.equal(await exportButton.getAttribute("aria-label"), "导出 JSON", "export button should have an accessible action label");
  assert.equal(await page.getByTestId("editor-mode-classic").getAttribute("aria-pressed"), "true", "classic should be the default editor mode");
  await page.getByTestId("editor-mode-rpgjs").click();
  const canvas = page.getByTestId("map-canvas");
  await canvas.waitFor({ state: "visible" });
  await page.waitForFunction(() => document.title === "CodeQuest · RPGJS 地图编辑器");
  assert.equal(await canvas.getAttribute("width"), "640");
  assert.equal(await canvas.getAttribute("height"), "480");
  const rpgColumns = await page.evaluate(() => [".left-panel", ".center-panel", ".right-panel"]
    .map((selector) => document.querySelector(selector).getBoundingClientRect().width));
  assertThreeColumnRatio(rpgColumns, "RPGJS");
  console.log("PASS RPGJS 桌面三栏宽度比接近 1:3:1");
  const mediaIndex = JSON.parse(await readFile(resolve(dist, "editor/assets/media-index.json"), "utf8"));

  async function assertDocsHelp(testId, path) {
    const link = page.getByTestId(testId).first();
    await link.waitFor({ state: "visible" });
    assert.equal(await link.evaluate((node) => node.tagName), "A");
    assert.equal(await link.getAttribute("href"), path);
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel") ?? "", /\bnoreferrer\b/);
    const labelled = `${await link.getAttribute("aria-label") ?? ""} ${await link.getAttribute("title") ?? ""}`;
    assert.match(labelled, /使用文档|User guide/);
  }

  for (const [testId, path] of [
    ["help-editor", "/docs/guide/editor"], ["help-editor-map", "/docs/editor/map"],
    ["help-editor-collision", "/docs/editor/collision"], ["help-editor-tools", "/docs/editor/tools"],
    ["help-editor-save", "/docs/editor/save"],
  ]) await assertDocsHelp(testId, path);
  console.log("PASS 编辑器公共帮助入口：Docusaurus 深链接新标签打开");

  async function clickCell(x, y) {
    const box = await canvas.boundingBox();
    assert(box, "map canvas has no bounding box");
    await page.mouse.click(box.x + x * 32 + 16, box.y + y * 32 + 16);
  }

  async function exportMap() {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-map").click(),
    ]);
    const path = await download.path();
    assert(path, "download has no local path");
    return JSON.parse(await readFile(path, "utf8"));
  }

  function assertThreeColumnRatio(widths, label) {
    const [left, center, right] = widths;
    assert(Math.abs(left - right) <= 1, `${label} side columns should be equal: ${widths.join("/")}`);
    assert(Math.abs(center / left - 3) <= 0.02, `${label} columns should be close to 1:3:1: ${widths.join("/")}`);
  }

  async function canvasMatches(width, height) {
    await page.waitForFunction(([w, h]) => {
      const node = document.querySelector('[data-testid="map-canvas"]');
      return node?.width === w * 32 && node?.height === h * 32;
    }, [width, height]);
  }

  async function applyInspectorSize(width, height, { confirm = true } = {}) {
    await page.getByTestId("map-map-001").click();
    await page.locator("#map-width").fill(String(width));
    await page.locator("#map-height").fill(String(height));
    await page.locator(".inspector form").getByRole("button", { name: "应用" }).click();
    await page.waitForFunction(([w, h]) => {
      const node = document.querySelector('[data-testid="map-canvas"]');
      return Boolean(document.querySelector('[data-testid="resize-confirm-dialog"]'))
        || (node?.width === w * 32 && node?.height === h * 32);
    }, [width, height]);
    const dialog = page.getByTestId("resize-confirm-dialog");
    if (await dialog.isVisible()) {
      if (!confirm) {
        await page.getByTestId("resize-cancel").click();
        await dialog.waitFor({ state: "detached" });
        return false;
      }
      await page.getByTestId("resize-confirm").click();
      await dialog.waitFor({ state: "detached" });
    }
    await canvasMatches(width, height);
    return true;
  }

  // One preview = one tile: every imported palette swatch must be an <img> in a
  // fixed 36×36 box, with no sheet background that could leak a neighbouring tile.
  async function assertPalettePreviews(label) {
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-testid="palette-tile"] .tile-swatch')];
      return images.length > 1 && images.every((img) => img.tagName === "IMG" && img.complete && img.naturalWidth > 0);
    });
    const swatches = await page.locator('[data-testid="palette-tile"]').evaluateAll((nodes) => nodes.map((node) => {
      const frame = node.querySelector(".tile-swatch-frame");
      const swatch = frame?.querySelector(".tile-swatch");
      const rect = swatch?.getBoundingClientRect();
      const style = swatch ? getComputedStyle(swatch) : null;
      return {
        isImg: swatch?.tagName === "IMG",
        width: rect?.width ?? 0, height: rect?.height ?? 0,
        backgroundImage: style?.backgroundImage ?? "",
        fit: style?.objectFit ?? "", rendering: style?.imageRendering ?? "",
        natural: swatch?.tagName === "IMG" ? [swatch.naturalWidth, swatch.naturalHeight] : [0, 0],
        src: swatch?.tagName === "IMG" ? swatch.getAttribute("src") : null,
      };
    }));
    assert(swatches.length > 1, `${label}: palette must contain many tiles`);
    for (const [index, swatch] of swatches.entries()) {
      assert(swatch.isImg, `${label}: swatch #${index} must be an <img>, not a background crop`);
      assert(Math.abs(swatch.width - 36) <= 0.5 && Math.abs(swatch.height - 36) <= 0.5,
        `${label}: swatch #${index} must be 36×36, got ${swatch.width}×${swatch.height}`);
      assert.equal(swatch.backgroundImage, "none", `${label}: swatch #${index} must not clip the sheet`);
      assert.equal(swatch.fit, "contain", `${label}: swatch #${index} object-fit`);
      assert.equal(swatch.rendering, "pixelated", `${label}: swatch #${index} image-rendering`);
      assert([8, 16, 32].includes(swatch.natural[0]) && [8, 16, 32].includes(swatch.natural[1]),
        `${label}: swatch #${index} natural size ${swatch.natural.join("×")}`);
      assert(swatch.src?.includes("/tiles/"), `${label}: swatch #${index} src ${swatch.src}`);
    }
    console.log(`PASS ${label}: ${swatches.length} 个 swatch 均为 36×36 独立 PNG <img>，backgroundImage=none`);
  }

  async function assertTabScroll(label, { deleteLayer = false } = {}) {
    const metrics = () => page.evaluate(() => {
      const box = document.querySelector(".left-scroll");
      const scene = document.querySelector("#panel-scene");
      const assets = document.querySelector("#panel-assets");
      const boxRect = box.getBoundingClientRect();
      const relative = (panel) => panel.getBoundingClientRect().top - boxRect.top;
      const assetPanel = assets.querySelector(".asset-panel");
      const last = assetPanel.lastElementChild;
      return {
        scrollTop: box.scrollTop,
        scrollHeight: box.scrollHeight,
        clientHeight: box.clientHeight,
        sceneDelta: relative(scene),
        assetsDelta: relative(assets),
        pageScrollY: window.scrollY,
        canvasTop: document.querySelector("#editor-main")?.getBoundingClientRect().top ?? 0,
        lastBottom: last.getBoundingClientRect().bottom - boxRect.top + box.scrollTop,
        sceneBorder: parseFloat(getComputedStyle(scene.querySelector(".scene-panel")).borderBottomWidth),
        assetPadding: parseFloat(getComputedStyle(assetPanel).paddingBottom),
      };
    });

    await page.getByTestId("tab-scene").click();
    await page.waitForFunction(() => document.querySelector(".left-scroll")?.scrollTop === 0);
    const sceneState = await metrics();
    assert.equal(sceneState.scrollTop, 0, `${label}: scene tab must return scrollTop to 0`);
    assert(Math.abs(sceneState.sceneDelta) <= 12, `${label}: scene panel top delta ${sceneState.sceneDelta}`);
    const before = await metrics();

    await page.getByTestId("tab-assets").click();
    await page.waitForFunction(() => {
      const box = document.querySelector(".left-scroll");
      const panel = document.querySelector("#panel-assets");
      return box && panel && box.scrollTop > 0
        && Math.abs(panel.getBoundingClientRect().top - box.getBoundingClientRect().top) <= 12;
    });
    const after = await metrics();
    assert(after.scrollTop > 0, `${label}: assets tab must scroll the container`);
    assert(Math.abs(after.assetsDelta) <= 12, `${label}: asset panel top delta ${after.assetsDelta}`);
    assert.equal(after.pageScrollY, before.pageScrollY, `${label}: tab click must not scroll the page`);
    assert(Math.abs(after.canvasTop - before.canvasTop) <= 1, `${label}: tab click must not move the canvas`);

    // Boundary survives a filtered-down list and (optionally) deleting a layer.
    await page.locator("#asset-kind").selectOption("font");
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="asset-"]').length > 0);
    if (deleteLayer) {
      await page.locator("#panel-scene .layer-row:has(.layer-actions > button:nth-child(5)) .layer-actions > button:nth-child(5)").first().click();
    }
    const filtered = await metrics();
    assert(filtered.lastBottom + filtered.assetPadding <= filtered.scrollHeight + 1,
      `${label}: last asset element ${filtered.lastBottom} + padding ${filtered.assetPadding} exceeds scrollHeight ${filtered.scrollHeight}`);
    assert(filtered.assetPadding >= 12, `${label}: asset panel needs bottom padding, got ${filtered.assetPadding}`);
    assert(filtered.sceneBorder >= 1, `${label}: scene/asset divider must stay visible, got ${filtered.sceneBorder}`);
    await page.locator("#asset-kind").selectOption("all");
    console.log(`PASS ${label}: 场景 scrollTop=${sceneState.scrollTop} / 素材 scrollTop=${after.scrollTop} rectΔ=${after.assetsDelta.toFixed(1)}px, 末项 ${filtered.lastBottom.toFixed(0)}+padding ${filtered.assetPadding}≤scrollHeight ${filtered.scrollHeight}`);
  }

  await page.getByTestId("tile-2").click();
  await clickCell(5, 5);
  let document = await exportMap();
  assert.equal(document.width, 20);
  assert.equal(document.height, 15);
  assert.equal(document.layers[0].data[5 * 20 + 5], 2);

  // Inspector 改宽高：放大/缩小后画布重绘、导出数据密集、无 pageerror。
  const denseness = (json) => {
    for (const layer of json.layers.filter((item) => item.type === "tilelayer")) {
      assert.equal(layer.data.length, json.width * json.height, `data.length != width*height (${layer.name})`);
      assert(layer.data.every((cell) => Number.isInteger(cell)), `${layer.name} contains undefined/sparse cells`);
    }
  };
  await applyInspectorSize(24, 18);
  assert.deepEqual(browserErrors, [], `enlarge pageerror: ${browserErrors.join("\n")}`);
  document = await exportMap();
  assert.equal(document.width, 24);
  assert.equal(document.height, 18);
  assert.equal(document.layers[0].data[5 * 24 + 5], 2, "enlarge must keep painted cells in place");
  denseness(document);
  console.log("PASS Inspector 放大 24×18：画布 768×576，导出 data.length=432，无 pageerror");

  await applyInspectorSize(20, 15);
  assert.deepEqual(browserErrors, [], `shrink pageerror: ${browserErrors.join("\n")}`);
  document = await exportMap();
  assert.equal(document.width, 20);
  assert.equal(document.height, 15);
  assert.equal(document.layers[0].data[5 * 20 + 5], 2, "shrink must keep painted cells in place");
  denseness(document);
  console.log("PASS Inspector 缩小 20×15：画布 640×480，导出 data.length=300，无 pageerror");

  await page.locator('[data-testid="layer-collision"].chip').click();
  await clickCell(6, 5);
  await page.locator('[data-testid="layer-events"].chip').click();
  await clickCell(7, 5);
  await page.locator("#event-id").fill("npc-e2e");
  await page.locator("#event-name").fill("E2E Guide");
  await page.locator("#event-x").fill("8");
  await page.locator("#event-y").fill("6");
  await page.getByTestId("save-event").click();
  await assertDocsHelp("help-editor-events", "/docs/editor/events");

  document = await exportMap();
  assert.equal(document.layers[1].data[5 * 20 + 6], 1);
  assert.equal(document.layers[2].objects.length, 3);
  const event = document.layers[2].objects.find((object) => object.properties.some((property) => property.name === "eventId" && property.value === "npc-e2e"));
  assert(event, "edited event missing from export");
  assert.equal(event.name, "E2E Guide");
  assert.equal(event.x, 8 * 32);
  assert.equal(event.y, 6 * 32);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("codequest-rpgjs-map-v1")));
  assert.equal(saved.tiles[5 * 20 + 5], 2);
  assert.equal(saved.collision[5 * 20 + 6], 1);
  assert(saved.events.some((item) => item.id === "npc-e2e"));

  await page.getByTestId("undo").click();
  document = await exportMap();
  assert(document.layers[2].objects.some((object) => object.properties.some((property) => property.name === "eventId" && property.value === "event-1")), "undo must restore the original event id");
  assert(!document.layers[2].objects.some((object) => object.properties.some((property) => property.name === "eventId" && property.value === "npc-e2e")), "undo must drop the renamed event id");
  await page.getByTestId("redo").click();
  document = await exportMap();
  assert(document.layers[2].objects.some((object) => object.properties.some((property) => property.name === "eventId" && property.value === "npc-e2e")), "redo must restore the renamed event id");
  assert(!document.layers[2].objects.some((object) => object.properties.some((property) => property.name === "eventId" && property.value === "event-1")), "redo must drop the original event id");

  await page.reload();
  await page.getByTestId("editor-mode-rpgjs").click();
  await canvas.waitFor({ state: "visible" });
  document = await exportMap();
  assert.equal(document.layers[0].data[5 * 20 + 5], 2);
  assert.equal(document.layers[1].data[5 * 20 + 6], 1);
  assert(document.layers[2].objects.some((object) => object.properties.some((property) => property.name === "eventId" && property.value === "npc-e2e")));

  const languageToggle = page.getByTestId("language-switcher");
  assert.equal(await languageToggle.locator("svg").count(), 1);
  assert(!(await languageToggle.innerText()).includes("中文"));
  await languageToggle.click();
  await page.getByRole("menuitemradio", { name: "English" }).click();
  await page.getByRole("heading", { name: "CodeQuest · RPGJS Map Editor" }).waitFor();
  await page.waitForFunction(() => document.title === "CodeQuest · RPGJS Map Editor");
  await languageToggle.focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await languageToggle.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  assert.equal(await languageToggle.getAttribute("aria-expanded"), "false");

  const exportedBuffer = Buffer.from(JSON.stringify(document));
  await page.locator('input[type="file"]').setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{") });
  await page.getByRole("alert").filter({ hasText: "not valid JSON" }).waitFor();
  await page.locator('input[type="file"]').setInputFiles({ name: "map.json", mimeType: "application/json", buffer: exportedBuffer });
  await page.getByRole("status").filter({ hasText: "Map imported successfully" }).waitFor();

  // 工具栏：图标 + 可见名称 + 下划线快捷键（同一份 TOOL_META 映射）。
  const brushUnderline = page.locator('[data-testid="tool-brush"] u');
  assert.equal(await brushUnderline.innerText(), "B");
  assert.equal(await page.locator('[data-testid="tool-brush"]').getAttribute("aria-keyshortcuts"), "B");
  const eventButton = page.locator('[data-testid="tool-event"]');
  assert.match((await eventButton.innerText()).replace(/\s+/g, " "), /Event \(N\)/);
  assert.equal(await eventButton.locator("u").innerText(), "N");
  assert.equal(await eventButton.getAttribute("aria-keyshortcuts"), "N");
  assert.match(await page.locator('[data-testid="tool-select"]').innerText(), /Select \(V\)/);
  console.log("PASS 工具栏英文名称与下划线快捷键、aria-keyshortcuts");

  await languageToggle.click();
  await page.getByRole("menuitemradio", { name: "中文" }).click();
  assert.match(await page.locator('[data-testid="tool-brush"]').innerText(), /画笔 \(B\)/);
  assert.equal(await page.locator('[data-testid="tool-brush"] u').innerText(), "B");
  console.log("PASS 工具栏中文名称与快捷键");

  // Tab 点击必须滚动左栏容器，且不带动页面/画布。
  await assertTabScroll("1440 tab scroll");

  // 素材卡：CC0 默认可用（可点击、非 disabled），点击自动登记许可。
  const firstAsset = page.locator('[data-testid^="asset-"]').first();
  await firstAsset.waitFor({ state: "visible" });
  assert.equal(await firstAsset.isDisabled(), false, "CC0 asset card must not be disabled");
  await firstAsset.click();
  console.log("PASS 素材卡可点击且未禁用");

  // 图块卡与图块集卡都显示独立 PNG；图块集只显示首块切片，不显示整表。
  await page.locator("#asset-pack").selectOption("kenney-tiny-town");
  await page.locator("#asset-kind").selectOption("tile");
  const sliceCard = page.getByTestId("asset-kenney/tiny-town/tile-0000");
  const sliceImage = sliceCard.locator(".asset-thumb img");
  await sliceImage.waitFor({ state: "visible" });
  await sliceImage.evaluate((img) => img.decode());
  const natural = await sliceImage.evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  assert(natural[0] > 0 && natural[1] > 0, `独立 PNG 未加载：${natural.join("x")}`);
  assert.equal(await sliceCard.locator(".asset-atlas-thumb").count(), 0, "独立 PNG 不应再叠加 atlas 裁剪");
  console.log(`PASS 素材卡直接显示独立 PNG（${natural.join("×")}）`);

  await page.locator("#asset-kind").selectOption("tilesheet");
  const sheetCard = page.getByTestId("asset-kenney/tiny-town/tilemap");
  const sheetPreview = sheetCard.locator(".asset-thumb img");
  await sheetPreview.waitFor({ state: "visible" });
  await sheetPreview.evaluate((img) => img.decode());
  const sheetPreviewSrc = await sheetPreview.getAttribute("src");
  assert.match(sheetPreviewSrc ?? "", /\/kenney\/tiny-town\/tiles\/tile-0000\.png$/, `图块集预览必须是首块切片，got ${sheetPreviewSrc}`);
  assert(!sheetPreviewSrc?.includes("tilesheets/"), "图块集卡片不应显示整张表");
  const sheetPreviewBox = await sheetPreview.boundingBox();
  assert(sheetPreviewBox && Math.abs(sheetPreviewBox.width - 42) <= 0.5 && Math.abs(sheetPreviewBox.height - 42) <= 0.5,
    `图块集预览必须固定 42×42，got ${JSON.stringify(sheetPreviewBox)}`);
  assert.equal(await sheetCard.locator(".asset-atlas-thumb").count(), 0, "图块集预览不应使用整表裁切");
  assert.match(await sheetCard.locator(".asset-meta").innerText(), /图块集（132 块）/);
  console.log("PASS 图块集卡片预览首块独立 PNG（42×42）并标注真实切片数");

  // 图块集不是整表一张贴图：点击 tilesheet 导入真实切片调色板，绘制后导出单元格尺寸。
  await page.locator("#asset-pack").selectOption("kenney-tiny-town");
  await page.locator("#asset-kind").selectOption("tilesheet");
  await page.getByTestId("asset-kenney/tiny-town/tilemap").click();
  const palette = page.locator('[data-testid="palette-tile"][data-tile-key^="kenney/tiny-town/tile-"]');
  await palette.first().waitFor({ state: "visible" });
  const paletteCount = await palette.count();
  assert(paletteCount > 1, `tilesheet must import many slices, got ${paletteCount}`);
  const chosenKey = await palette.nth(42).getAttribute("data-tile-key");
  assert(chosenKey, "palette tile must expose its tileKey");
  const chosenSwatch = palette.nth(42).locator(".tile-swatch");
  await chosenSwatch.waitFor({ state: "visible" });
  assert.equal(await palette.nth(42).getAttribute("style"), null, "裁剪 style 不应挂在带文字的按钮上");
  const sliceAsset = mediaIndex.assets.find((item) => item.id === chosenKey);
  assert(sliceAsset?.atlas, "palette tile must be an atlas slice");
  assert.match(sliceAsset.path, /\/tiles\//, "palette tile must use its own PNG");
  await assertPalettePreviews("亮色 1440");
  await palette.nth(42).click();
  await page.getByTestId("layer-ground").click();
  await clickCell(4, 4);
  document = await exportMap();
  const sheetTileset = (document.tilesets ?? []).find((tileset) => tileset.properties?.some((property) => property.name === "tilesetId" && String(property.value).includes("tiny-town")));
  assert(sheetTileset, "painted tilesheet missing from exported tilesets");
  assert.equal(sheetTileset.tilewidth, 16, "tilesheet cell width must be 16px, not 203px");
  assert.equal(sheetTileset.tileheight, 16, "tilesheet cell height must be 16px, not 186px");
  assert(sheetTileset.tilecount > 1, "tilesheet export must contain every slice");
  assert.equal(sheetTileset.image, "kenney/tiny-town/tilemap");
  const gid = document.layers[0].data[4 * 20 + 4];
  const paintedSlice = sheetTileset.tiles[gid - sheetTileset.firstgid];
  assert.equal(paintedSlice?.id, chosenKey, "exported GID must map one-to-one to the selected tileKey");
  console.log(`PASS tilesheet 导入 ${paletteCount} 块真实切片，绘制与导出 16×16 GID 映射`);
  await page.locator("#asset-pack").selectOption("");
  await page.locator("#asset-kind").selectOption("all");

  // 深色模式：首帧前脚本 + 顶栏切换 + localStorage 持久化。
  const themeToggle = page.getByTestId("theme-toggle");
  await themeToggle.waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme === "dark"), false);
  await themeToggle.click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  assert.equal(await page.evaluate(() => localStorage.getItem("codequest-theme")), "dark");
  const darkThumb = await page.locator(".asset-thumb").first().evaluate((node) => {
    const computed = getComputedStyle(node);
    return { color: computed.backgroundColor, image: computed.backgroundImage };
  });
  assert.match(darkThumb.image, /linear-gradient/, "透明图块下应保留棋盘格");
  assert.notEqual(darkThumb.color, "rgb(255, 255, 255)", "深色模式棋盘格底色不能是白色");
  console.log("PASS 深色模式棋盘格底色与图块不冲突");
  await assertPalettePreviews("深色 1440");
  await page.reload();
  await page.getByTestId("editor-mode-switch").waitFor({ state: "visible" });
  await page.getByTestId("editor-mode-rpgjs").click();
  await canvas.waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "theme must survive reload");
  assert.equal(await page.getByTestId("theme-toggle").getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 960, height: 800 });
  await assertPalettePreviews("深色 960");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByTestId("theme-toggle").click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  console.log("PASS 主题切换与 localStorage 持久化");

  // 960×800 两栏：无 narrow-overlay、无横向溢出。
  await page.setViewportSize({ width: 960, height: 800 });
  assert.equal(await page.locator(".narrow-overlay").count(), 0, "960px must not show narrow overlay");
  let overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "editor page overflows horizontally at 960px");
  assert.equal(await page.getByTestId("help-editor").first().isVisible(), true, "960px 文档入口应可见");
  assert.equal(await page.getByTestId("help-editor-tools").isVisible(), true, "960px 工具帮助应可见");
  assert.equal(await page.getByTestId("help-editor").first().locator(".section-help-label").isVisible(), false, "960px 文字标签应收起");
  console.log("PASS 960×800 两栏无 narrow-overlay、无横向溢出，帮助按钮可见且标签收起");

  await assertTabScroll("960 tab scroll", { deleteLayer: true });
  await assertDocsHelp("help-editor-assets", "/docs/editor/assets");

  // 刷新恢复：持久化的 assets tab 必须直接落在素材区，而不是停在场景顶部。
  // 经典编辑是默认模式；先切回 RPGJS 才能观察地图工作区的持久化 UI 状态。
  await page.reload();
  await page.getByTestId("editor-mode-switch").waitFor({ state: "visible" });
  await page.getByTestId("editor-mode-rpgjs").click();
  await canvas.waitFor({ state: "visible" });
  // The classic default mode does not mount the map scroll container, so re-selecting the
  // persisted assets tab is what triggers its scroll restore after switching to RPGJS.
  await page.getByTestId("tab-scene").click();
  await page.getByTestId("tab-assets").click();
  await page.waitForFunction(() => {
    const box = document.querySelector(".left-scroll");
    const panel = document.querySelector("#panel-assets");
    return box && panel && box.scrollTop > 0
      && Math.abs(panel.getBoundingClientRect().top - box.getBoundingClientRect().top) <= 12;
  });
  const restored = await page.evaluate(() => {
    const box = document.querySelector(".left-scroll");
    const panel = document.querySelector("#panel-assets");
    return {
      scrollTop: box.scrollTop,
      delta: panel.getBoundingClientRect().top - box.getBoundingClientRect().top,
    };
  });
  assert.equal(await page.getByTestId("tab-assets").getAttribute("aria-selected"), "true");
  assert(restored.scrollTop > 0, "restored assets tab must keep the scroll position");
  assert(Math.abs(restored.delta) <= 12, `restored asset panel top delta ${restored.delta}`);
  console.log(`PASS 刷新恢复素材 tab: scrollTop=${restored.scrollTop} rectΔ=${restored.delta.toFixed(1)}px`);

  // 折叠：左栏轨道 44px，按钮垂直居中，不产生横向滚动。
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByTestId("collapse-left").click();
  const grid = page.locator(".workspace-grid");
  assert.match(await grid.getAttribute("class"), /is-left-collapsed/);
  const railWidth = await grid.locator(":scope > *").first().evaluate((node) => node.getBoundingClientRect().width);
  assert(railWidth < 100, `collapsed left rail should be < 100px, got ${railWidth}`);
  overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "collapsed left rail must not cause horizontal scroll");
  await page.getByTestId("reopen-left").click();
  assert.doesNotMatch(await grid.getAttribute("class"), /is-left-collapsed/);
  console.log("PASS 左栏折叠 44px 轨道与居中重开按钮");

  // 本地运行预览：出生点、移动、互动对话、选项、重置、Esc 关闭。
  await page.getByTestId("run-preview").click();
  const overlay = page.getByTestId("run-preview-overlay");
  await overlay.waitFor({ state: "visible" });
  await assertDocsHelp("help-editor-preview", "/docs/editor/preview");
  assert.match(await page.getByTestId("preview-local-badge").innerText(), /本地预览|Local preview/);
  assert.match(await page.getByTestId("preview-help").innerText(), /Ctrl\/Cmd\+Enter|不连接服务器|no server/);
  const playerPos = () => page.getByTestId("preview-player").evaluate((node) => ({ x: node.dataset.x, y: node.dataset.y }));
  assert.deepEqual(await playerPos(), { x: "3", y: "4" }, "preview must start at project.start.spawn");
  await page.getByTestId("preview-zoom-2").click();
  const canvasWidth = await page.getByTestId("preview-canvas").evaluate((node) => node.getBoundingClientRect().width);
  assert.equal(Math.round(canvasWidth), 20 * 32 * 2, "2× zoom must scale the canvas");
  await page.getByTestId("preview-zoom-1").click();
  await page.getByTestId("preview-collision").click();
  assert.equal(await page.getByTestId("preview-collision").getAttribute("aria-pressed"), "true");
  for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector('[data-testid="preview-player"]')?.dataset.y === "7");
  await page.keyboard.press("Space");
  await page.getByTestId("preview-dialog").waitFor();
  assert.match(await page.getByTestId("preview-dialog-text").innerText(), /你好/);
  await page.getByTestId("preview-dialog-continue").click();
  await page.keyboard.press("r");
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="preview-player"]');
    return node?.dataset.x === "3" && node?.dataset.y === "4";
  });
  await page.keyboard.press("Escape");
  await overlay.waitFor({ state: "detached" });
  assert.deepEqual(browserErrors, [], `run preview pageerror: ${browserErrors.join("\n")}`);
  console.log("PASS 本地运行预览：出生点/缩放/碰撞叠加/方向键/空格对话/R 重置/Esc 关闭，无 pageerror");

  // 地图尺寸调整：放大/缩小/单改宽高后，已画图块坐标不变，网格与数据一致，无 pageerror。
  await page.getByTestId("tile-2").click();
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [5, 3]]) await clickCell(x, y);
  const beforeResize = JSON.parse(await page.evaluate(() => localStorage.getItem("codequest-editor-draft-v1")));
  const mapId = beforeResize.ui?.activeMapId || Object.keys(beforeResize.bundle.maps)[0];
  const beforeMap = beforeResize.bundle.maps[mapId];
  const painted = [[1,1],[2,1],[1,2],[5,3]];
  const assertResize = async (width, height, label) => {
    await applyInspectorSize(width, height);
    const record = JSON.parse(await page.evaluate(() => localStorage.getItem("codequest-editor-draft-v1")));
    const map = record.bundle.maps[record.ui?.activeMapId || mapId];
    assert.equal(map.width, width, `${label} width`);
    assert.equal(map.height, height, `${label} height`);
    for (const layer of map.layers) assert.equal(layer.data.length, width * height, `${label} ${layer.id} length`);
    for (const [x, y] of painted) {
      if (x >= width || y >= height) continue;
      const expected = beforeMap.layers.find((l) => l.id === "ground").data[y * beforeMap.width + x];
      const cell = map.layers.find((l) => l.id === "ground").data[y * width + x];
      assert.deepEqual(cell, expected, `${label} cell ${x},${y}`);
    }
    const dims = await canvas.evaluate((node) => ({ w: node.width, h: node.height, sw: node.style.width, sh: node.style.height }));
    assert.deepEqual(dims, { w: width * 32, h: height * 32, sw: `${width * 32}px`, sh: `${height * 32}px` }, `${label} canvas dims`);
  };
  await assertResize(24, 18, "grow");
  await assertResize(16, 12, "shrink");
  await assertResize(20, 12, "width-only");
  await assertResize(20, 16, "height-only");
  await assertResize(20, 15, "back");
  assert.deepEqual(browserErrors, [], `resize pageerror: ${browserErrors.join("\n")}`);
  console.log("PASS 地图尺寸调整：坐标保持/网格与数据一致/无 pageerror");

  // Shrink warning: paint the bottom-right corner (tile + collision + interaction),
  // then verify cancel/Esc/backdrop leave everything untouched and only an explicit
  // confirmation crops the map.
  await page.locator('[data-testid="layer-tiles"].chip').click();
  await page.getByTestId("tile-2").click();
  await clickCell(19, 14);
  await page.locator('[data-testid="layer-collision"].chip').click();
  await clickCell(19, 14);
  await page.locator('[data-testid="layer-events"].chip').click();
  await clickCell(19, 14);
  await page.locator("#event-id").fill("npc-corner");
  await page.locator("#event-name").fill("Corner Guide");
  await page.getByTestId("save-event").click();
  await page.waitForFunction(() => {
    const record = JSON.parse(localStorage.getItem("codequest-editor-draft-v1"));
    const id = record.ui?.activeMapId || Object.keys(record.bundle.maps)[0];
    const map = record.bundle.maps[id];
    const ground = map?.layers?.find((layer) => layer.id === "ground");
    const collision = map?.layers?.find((layer) => layer.id === "collision");
    return Boolean(ground?.data[14 * map.width + 19])
      && collision?.data[14 * map.width + 19] === 1
      && map.objects.some((object) => object.eventId === "npc-corner");
  });
  const draftAtCorner = () => page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem("codequest-editor-draft-v1"));
    const id = record.ui?.activeMapId || Object.keys(record.bundle.maps)[0];
    const map = record.bundle.maps[id];
    return {
      width: map.width,
      height: map.height,
      ground: map.layers.find((layer) => layer.id === "ground").data[14 * map.width + 19] ?? null,
      collision: map.layers.find((layer) => layer.id === "collision").data[14 * map.width + 19] ?? null,
      eventIds: map.objects.map((object) => object.eventId),
    };
  });
  const beforeShrink = await draftAtCorner();
  assert.equal(beforeShrink.width, 20, "shrink warning fixture width");
  assert.equal(beforeShrink.collision, 1, "shrink warning fixture collision");

  const dialog = page.getByTestId("resize-confirm-dialog");
  await page.getByTestId("map-map-001").click();
  await page.locator("#map-width").fill("16");
  await page.locator("#map-height").fill("12");
  await page.locator(".inspector form").getByRole("button", { name: "应用" }).click();
  await dialog.waitFor({ state: "visible" });
  assert.equal(await dialog.getAttribute("role"), "dialog");
  assert.equal(await dialog.getAttribute("aria-modal"), "true");
  assert(await dialog.getAttribute("aria-labelledby"), "dialog needs a labelled title");
  assert.match(await dialog.innerText(), /图块/);
  assert.match(await dialog.innerText(), /碰撞格/);
  assert.match(await dialog.innerText(), /对象/);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "resize-cancel", "cancel must take initial focus");
  await page.getByTestId("resize-cancel").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await draftAtCorner(), beforeShrink, "cancel must not mutate the map");
  await page.waitForFunction(() => document.querySelector("#map-width")?.value === "20" && document.querySelector("#map-height")?.value === "15");
  assert.equal(await page.locator("#map-width").inputValue(), "20", "cancel must roll width back");
  assert.equal(await page.locator("#map-height").inputValue(), "15", "cancel must roll height back");

  for (const dismiss of ["Escape", "backdrop"]) {
    await page.locator("#map-width").fill("16");
    await page.locator("#map-height").fill("12");
    await page.locator(".inspector form").getByRole("button", { name: "应用" }).click();
    await dialog.waitFor({ state: "visible" });
    if (dismiss === "Escape") await page.keyboard.press("Escape");
    else await page.mouse.click(5, 5);
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await draftAtCorner(), beforeShrink, `${dismiss} must not mutate the map`);
  }

  assert.equal(await applyInspectorSize(16, 12), true, "confirmed shrink must apply");
  assert.equal(await dialog.count(), 0, "confirming must not reopen the dialog");
  const afterShrink = await draftAtCorner();
  assert.deepEqual({ width: afterShrink.width, height: afterShrink.height }, { width: 16, height: 12 });
  assert.equal(afterShrink.ground, null, "out-of-bounds tile must be cropped");
  assert.equal(afterShrink.collision, null, "out-of-bounds collision must be cropped");
  assert(!afterShrink.eventIds.includes("npc-corner"), "out-of-bounds interaction must be dropped");
  assert.deepEqual(browserErrors, [], `resize confirm pageerror: ${browserErrors.join("\n")}`);
  console.log("PASS 缩小确认：越界预览/取消回滚/Esc/遮罩/确认裁剪，无二次弹窗与 pageerror");

  // 修改草稿事件后重开预览：选项块可直接点击，且地图改尺寸后不崩溃。
  await page.evaluate(() => {
    const key = "codequest-editor-draft-v1";
    const record = JSON.parse(localStorage.getItem(key));
    const path = "events/event-guide.json";
    const next = JSON.parse(record.bundle.files[path]);
    next.blocks = [
      { id: "b-guide-dialog", type: "dialog", text: "预览对话文本" },
      { id: "b-guide-choice", type: "choice", prompt: "选择下一步", options: [
        { id: "continue", text: "前往下一层", then: [{ id: "b-guide-reply", type: "dialog", text: "你选择了继续" }] },
        { id: "stay", text: "留下来", then: [] },
      ] },
    ];
    record.bundle.files[path] = JSON.stringify(next);
    localStorage.setItem(key, JSON.stringify(record));
  });
  await page.reload();
  await page.getByTestId("editor-mode-switch").waitFor({ state: "visible" });
  await page.getByTestId("editor-mode-rpgjs").click();
  await canvas.waitFor({ state: "visible" });
  await applyInspectorSize(22, 16);
  await page.getByTestId("run-preview").click();
  await overlay.waitFor({ state: "visible" });
  const overlayBox = await overlay.boundingBox();
  assert(overlayBox && overlayBox.width > 1200 && overlayBox.height > 800, "run preview must be a full-screen overlay");
  for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector('[data-testid="preview-player"]')?.dataset.y === "7");
  await page.keyboard.press("Space");
  await page.getByTestId("preview-dialog").waitFor();
  assert.equal(await page.getByTestId("preview-dialog-text").innerText(), "预览对话文本");
  await page.getByTestId("preview-dialog-continue").click();
  await page.getByTestId("preview-choice-continue").click();
  assert.equal(await page.getByTestId("preview-dialog-text").innerText(), "你选择了继续");
  await page.getByTestId("preview-dialog-continue").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="preview-log"]')?.textContent?.includes("showChoices"));
  assert.match(await page.getByTestId("preview-log").innerText(), /b-guide-choice.*showChoices/);
  await page.keyboard.press("Escape");
  await overlay.waitFor({ state: "detached" });
  assert.equal((await exportMap()).width, 22, "closing preview must not write back to the draft");
  assert.deepEqual(browserErrors, [], `draft preview pageerror: ${browserErrors.join("\n")}`);
  console.log("PASS 草稿改动即时反映：对话→选项→分支对话，改尺寸后重开预览无 pageerror 且不回写草稿");

  await page.getByTestId("publish").click();
  await assertDocsHelp("help-editor-publish", "/docs/editor/publish");
  await page.getByTestId("publish-close").click();
  await page.getByTestId("new-course").click();
  await assertDocsHelp("help-editor-new", "/docs/editor/new");
  await page.locator('[data-testid="course-wizard"] .section-heading button').click();
  assert.equal((await exportMap()).width, 22, "closing dialogs must keep the current draft");

  // Classic mode: separate draft storage, level + dialogue authoring, validation and file-tree export.
  await page.getByTestId("editor-mode-classic").click();
  await page.getByTestId("classic-workspace").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("editor-mode-classic").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".header-more .section-help").count(), 0,
    "classic header-more should not contain the duplicate text help button");
  assert.equal(await page.getByTestId("help").count(), 1, "classic header should keep the help icon button");
  const classicPanelStructure = await page.evaluate(() => {
    const pane = document.querySelector(".classic-flow-pane");
    const panel = pane?.querySelector(".classic-flow-panel");
    if (!pane || !panel) throw new Error("classic flow panel missing");
    return {
      cards: pane.querySelectorAll(".classic-section").length,
      stacks: pane.querySelectorAll(".classic-panel-stack").length,
      directSections: [...panel.children].filter((child) => child.classList.contains("classic-panel-section")).length,
    };
  });
  assert.equal(classicPanelStructure.cards, 0, "classic right pane should not contain nested cards");
  assert.equal(classicPanelStructure.stacks, 0, "classic course sections should not use nested panel stacks");
  assert(classicPanelStructure.directSections >= 3, "classic course sections should render directly inside the active tab panel");
  console.log("PASS classic 右栏页签面板移除 classic-section 卡片与嵌套堆栈");

  await page.getByTestId("classic-lang-python").check();
  await page.getByTestId("classic-add-level").click();
  await page.getByTestId("classic-level-l01").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-form").waitFor({ state: "visible" });
  assert.equal(await page.locator('.classic-flow-panel > [data-testid="classic-level-form"]').count(), 1,
    "classic level form should render directly inside the active tab panel");
  await page.getByTestId("classic-level-title").fill("第一关");
  await page.getByTestId("classic-template-language").selectOption("python");
  await page.getByTestId("classic-challenge-template").fill('print("hello")\n');
  await page.getByTestId("classic-template-language").selectOption("javascript");
  await page.getByTestId("classic-challenge-template").fill('console.log("hello");\n');
  await page.getByTestId("classic-testcase-editor").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-level-judge-bound").count(), 0,
    "classic editor must not expose a bound judge");
  const firstVisibility = page.getByTestId("classic-testcase-visibility-t1");
  await firstVisibility.selectOption("title");
  await firstVisibility.selectOption("public");
  assert.equal(await firstVisibility.inputValue(), "public");

  // Add a second chapter/level through the authoring UI so the real player contents has real groups to navigate.
  await page.locator(".classic-explorer-item").first().click();
  await page.getByTestId("classic-add-chapter").click();
  await page.getByLabel("章节标题").nth(1).fill("进阶章节");
  await page.getByTestId("classic-add-level").click();
  await page.getByTestId("classic-level-l02").waitFor({ state: "visible" });
  await page.getByTestId("classic-level-title").fill("第二关");
  await page.getByTestId("classic-level-chapter").selectOption({ label: "进阶章节" });
  await page.getByTestId("classic-level-objective").fill("完成进阶挑战。");
  await page.getByTestId("classic-level-l01").click();

  await page.getByTestId("classic-add-dialogue").click();
  await page.getByTestId("classic-dialogue-d01").waitFor({ state: "visible" });
  await page.getByTestId("classic-dialogue-d01").click();
  await page.getByTestId("classic-node-text-n1").waitFor({ state: "visible" });
  await page.getByTestId("classic-node-text-n1").fill("你好，冒险者");
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /n1.*n2/s);
  await page.getByTestId("classic-play-dialogue").click();

  // Speakers are project-level, so portrait and subtitle live in the course panel.
  await page.getByTestId("classic-tab-course").click();
  await page.getByTestId("classic-course-info").waitFor({ state: "visible" });
  await page.getByTestId("classic-speaker-subtitle-mentor").fill("编程引路人");
  await page.getByTestId("classic-speaker-portrait-mentor").fill("https://example.test/portrait.png");
  await page.waitForTimeout(100);
  assert.equal(externalMediaRequests, 0, "editor preview must not request external media URLs blocked by CSP");
  await page.getByTestId("classic-speaker-portrait-mentor").fill("");
  await page.getByTestId("classic-tab-dialogues").click();
  await page.getByTestId("classic-dialogue-graph").waitFor({ state: "visible" });

  // The editor hosts the real learner player in an iframe and only posts the draft pack.
  const previewFrame = page.getByTestId("classic-preview-frame");
  await previewFrame.waitFor({ state: "visible" });
  await page.getByTestId("classic-preview-loading").waitFor({ state: "detached" });
  const player = page.frameLocator('[data-testid="classic-preview-frame"]');
  await player.locator(".classic-page").waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-testid="classic-student-workbench"]').count(), 0,
    "editor must not mount its old inline student workbench");
  const dialogueFrame = player.locator(".classic-dialogue-frame");
  await dialogueFrame.waitFor({ state: "visible" });
  await dialogueFrame.locator(".classic-dialogue-text").filter({ hasText: "你好，冒险者" }).waitFor();
  const placement = await dialogueFrame.evaluate((node) => ({
    position: getComputedStyle(node).position,
    placement: node.getAttribute("data-fixed-placement"),
    variant: node.getAttribute("data-variant"),
  }));
  assert.deepEqual(placement, { position: "fixed", placement: "mid-top", variant: "plain" },
    "a fixed dialogue without an avatar must stay at mid-top");
  assert.equal(await player.locator(".classic-dialogue-frame").count(), 1, "only one dialogue frame may render");
  await page.getByTestId("classic-node-text-n1").fill("你好，新的冒险者");
  await dialogueFrame.locator(".classic-dialogue-text").filter({ hasText: "你好，新的冒险者" }).waitFor();
  await page.getByTestId("classic-node-text-n1").fill("你好，冒险者");
  await dialogueFrame.locator(".classic-dialogue-text").filter({ hasText: "你好，冒险者" }).waitFor();
  console.log("PASS classic 真实播放器 iframe：postMessage 实时文本更新、无头像 mid-top 固定对话与单实例");

  // Teacher notes stay an editor-side Markdown panel below the iframe.
  await page.locator('[data-testid="classic-preview-notes"] summary').click();
  const teacherContent = page.getByTestId("classic-teacher-content-input");
  await teacherContent.waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-teacher-content-preview").locator('[data-testid="classic-preview-frame"]').count(), 0,
    "teacher Markdown preview must not mount the dialogue player");
  await teacherContent.fill("# 教师笔记\n\n**重点**：stdout，行内公式 $a^2+b^2=c^2$。\n\n$$\\frac{a}{b}$$\n\n<script>window.__teacherMarkdown = true</script>\n\n```javascript\nconst answer = 42;\n```");
  const teacherPreview = page.getByTestId("classic-teacher-content-preview");
  await teacherPreview.getByRole("heading", { name: "教师笔记", exact: true }).waitFor();
  assert.equal(await teacherPreview.locator("strong").innerText(), "重点");
  await teacherPreview.locator(".katex").first().waitFor();
  assert.ok(await teacherPreview.locator(".katex").count() >= 2, "teacher Markdown should render inline and display math");
  assert.equal(await teacherPreview.locator(".katex-display").count(), 1, "teacher Markdown should render display math");
  assert.match(await teacherPreview.locator("code").last().innerText(), /const answer = 42/);
  assert.ok(await teacherPreview.locator(".hljs-keyword").count() > 0,
    "fenced JavaScript must receive syntax highlighting");
  assert.equal(await teacherPreview.locator("script, img").count(), 0,
    "raw HTML must stay escaped in teacher Markdown");
  assert.equal(await page.evaluate(() => window.__teacherMarkdown === undefined), true,
    "teacher Markdown must not execute raw scripts");
  console.log("PASS classic 教师内容文本框：Markdown 渲染、代码高亮、原始 HTML 转义与对话解耦");

  // The preview pane itself is narrow, so the real player uses a collapsible contents drawer.
  const tocToggle = player.getByTestId("classic-toc-toggle");
  const previewToc = player.getByTestId("classic-toc");
  assert.equal(await tocToggle.getAttribute("aria-expanded"), "false", "narrow preview should collapse contents by default");
  await tocToggle.click();
  await previewToc.waitFor({ state: "visible" });
  assert.deepEqual(await previewToc.locator(".classic-chapter h3").allInnerTexts(), ["第一章节", "进阶章节"]);
  assert.equal(await player.getByTestId("classic-level-l01").getAttribute("aria-current"), "page");
  await player.getByTestId("classic-level-l02").click();
  await previewToc.waitFor({ state: "hidden" });
  await player.locator(".classic-level-head h2").filter({ hasText: "第二关" }).waitFor();
  await tocToggle.click();
  await previewToc.waitFor({ state: "visible" });
  assert.equal(await player.getByTestId("classic-level-l02").getAttribute("aria-current"), "page");
  await player.getByTestId("classic-level-l01").click();
  await previewToc.waitFor({ state: "hidden" });
  await player.locator(".classic-level-head h2").filter({ hasText: "第一关" }).waitFor();
  await tocToggle.click();
  await previewToc.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await previewToc.waitFor({ state: "hidden" });
  assert.equal(await tocToggle.getAttribute("aria-expanded"), "false", "Escape should collapse the real player contents");
  console.log("PASS classic 真实播放器目录：抽屉展开、章节分组、翻关与 Esc 折叠");

  // Finish the event-flow preview, then run the authored template inside the iframe judge panel.
  const skipButton = player.locator(".classic-dialogue-actions").getByRole("button", { name: "跳过" });
  await skipButton.waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const frame = document.querySelector('[data-testid="classic-preview-frame"]')?.contentDocument;
    return frame?.querySelector('.classic-dialogue-frame')?.getAttribute('data-phase') === 'ready'
      && !frame?.querySelector('.classic-dialogue-actions button:last-child')?.disabled;
  });
  // The aria-live transcript must not be visible, otherwise the finished line
  // is painted twice inside the dialog box.
  const liveRegion = await player.locator(".classic-dialogue-live").evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return { width: rect.width, height: rect.height, position: style.position, overflow: style.overflow, clip: style.clip };
  });
  assert.equal(liveRegion.position, "absolute", "aria-live transcript must be out of flow");
  assert(liveRegion.width <= 1 && liveRegion.height <= 1, "aria-live transcript must stay visually hidden");
  assert.notEqual(liveRegion.clip, "auto", "aria-live transcript must be clipped");

  // Reaching END must complete from the last line's exit animation instead of
  // rendering a second, empty dialog frame.
  await page.evaluate(() => {
    const doc = document.querySelector('[data-testid="classic-preview-frame"]')?.contentDocument;
    const samples = [];
    window.__dialogueEndSamples = samples;
    const timer = setInterval(() => {
      const frame = doc?.querySelector(".classic-dialogue-frame");
      if (!frame) { samples.push({ gone: true }); return; }
      samples.push({
        phase: frame.getAttribute("data-phase"),
        text: frame.querySelector(".classic-dialogue-text")?.textContent ?? "",
      });
    }, 16);
    setTimeout(() => clearInterval(timer), 2500);
  });
  await skipButton.click();
  await dialogueFrame.waitFor({ state: "detached" });
  await page.waitForTimeout(150);
  const endSamples = await page.evaluate(() => window.__dialogueEndSamples ?? []);
  const emptyExit = endSamples.filter((sample) => !sample.gone && sample.phase === "exiting" && sample.text === "");
  assert.deepEqual(emptyExit, [], "END must not render an empty dialog frame before closing");
  await player.getByTestId("classic-run").click();
  await player.locator(".judge-panel .cases").waitFor({ state: "visible" });
  assert.match(await player.locator(".judge-panel").innerText(), /hello/);
  assert(runtimeWorkerResponses.length > 0, "JavaScript preview must request the runtime worker");
  assert(runtimeWorkerResponses.every((response) => response.csp.includes("script-src 'self' 'unsafe-eval'")),
    "runtime worker responses must allow eval only inside the worker");
  assert(runtimeWorkerResponses.every((response) => response.cache === "no-cache"),
    "runtime worker CSP responses must be revalidated");
  assert.deepEqual(evalErrors, [], `unsafe-eval console errors: ${evalErrors.join("\n")}`);
  console.log("PASS classic JavaScript 预览：iframe 内真实判题面板、Worker eval-only CSP、no-cache 与无控制台错误");

  await page.setViewportSize({ width: 1024, height: 768 });
  const narrowLayout = await player.locator("body").evaluate(() => ({
    pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
  }));
  assert.deepEqual(narrowLayout, { pageOverflow: false },
    "real player should stay inside the narrow iframe without horizontal overflow");
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log("PASS classic 学生预览：窄屏 iframe 内无横向溢出");

  assert.equal(await page.getByTestId("classic-tour-replay").count(), 0, "driver.js should not be embedded in the editor");
  await page.getByTestId("classic-node-guide-n1").selectOption("judge");
  await page.getByTestId("classic-node-guide-title-n1").fill("开始挑战");
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /GUIDE · judge/);
  console.log("PASS classic 可编辑引导剧情：节点目标与标题写入对话图");

  await page.route("**/api/v1/editor/media", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ mediaId: "intro", path: "sounds/intro.wav", sha256: "a".repeat(64), size: 44 }),
  }));
  await page.getByTestId("classic-media-import").click();
  await page.getByTestId("classic-media-upload-dialog").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-media-file").count(), 1);
  assert.equal(await page.getByTestId("classic-media-id").count(), 1);
  assert.equal(await page.getByTestId("classic-media-license-mode").inputValue(), "none");
  assert.equal(await page.getByTestId("classic-media-license").count(), 0, "no-declaration mode should hide license fields");
  assert.equal(await page.getByTestId("classic-media-author").count(), 0, "no-declaration mode should hide attribution fields");
  await page.getByTestId("classic-media-license-mode").selectOption("declare");
  assert.equal(await page.getByTestId("classic-media-license").count(), 1);
  assert.match(await page.getByTestId("classic-media-license").innerText(), /ARR/);
  assert.match(await page.getByTestId("classic-media-license").innerText(), /CC-BY-SA-4\.0/);
  await page.getByTestId("classic-media-license-mode").selectOption("none");
  await page.getByTestId("classic-media-file").setInputFiles({
    name: "intro.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from("UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=", "base64"),
  });
  await page.getByTestId("classic-media-upload-submit").click();
  await page.getByTestId("classic-media-upload-success").waitFor({ state: "visible" });
  await page.locator('[data-testid="classic-media-upload-dialog"] .publish-actions button').last().click();
  await page.getByTestId("classic-media-upload-dialog").waitFor({ state: "detached" });
  await page.getByTestId("classic-node-voice-n1").fill("intro");
  await page.waitForTimeout(150);
  assert.deepEqual(mediaCspErrors, [], `media CSP console errors: ${mediaCspErrors.join("\n")}`);
  assert.deepEqual(htmlPatternErrors, [], `HTML pattern console errors: ${htmlPatternErrors.join("\n")}`);
  await page.getByTestId("classic-node-voice-n1").fill("");
  console.log("PASS classic 媒体上传、许可表单与 data URL 音频无 media-src 控制台错误");

  assert.equal(await page.getByTestId("classic-remove-node-n2").isDisabled(), true,
    "the terminal end node must not be deletable");
  await page.getByTestId("classic-add-node-line").click();
  await page.getByTestId("classic-remove-node-n01").waitFor({ state: "visible" });
  await page.getByTestId("classic-remove-node-n01").click();
  await page.getByTestId("classic-delete-node-dialog").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("classic-delete-node-dialog").evaluate((node) => node.parentElement?.parentElement === document.body), true,
    "delete confirmation should portal to body instead of rendering inside the scroll pane");
  assert.equal(await page.getByTestId("classic-node-select-n01").count(), 1,
    "opening the confirmation must not delete the node yet");
  await page.getByTestId("classic-delete-node-cancel").click();
  await page.getByTestId("classic-delete-node-dialog").waitFor({ state: "detached" });
  assert.equal(await page.getByTestId("classic-node-select-n01").count(), 1,
    "cancelling must keep the node");
  await page.getByTestId("classic-remove-node-n01").click();
  await page.getByTestId("classic-delete-node-confirm").click();
  await page.getByTestId("classic-node-select-n01").waitFor({ state: "detached" });
  assert.match(await page.getByTestId("classic-dialogue-graph").innerText(), /n1.*n2/s);
  console.log("PASS classic 事件流节点删除：卡片入口、二次确认、取消保留、确认删除与结束节点保护");

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 1280, height: 800 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(viewport);
    const layout = await page.evaluate(() => {
      const measure = (selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`missing layout element: ${selector}`);
        const box = element.getBoundingClientRect();
        return {
          top: box.top, bottom: box.bottom, width: box.width, height: box.height,
          clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
        };
      };
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        documentHeight: document.documentElement.scrollHeight,
        workspace: measure(".classic-workspace"),
        grid: measure(".classic-flow-grid"),
        explorer: measure(".classic-explorer-pane"),
        preview: measure(".classic-preview-pane"),
        flow: measure(".classic-flow-pane"),
        footer: measure(".editor-footer"),
      };
    });
    assert(layout.documentWidth <= layout.viewportWidth, `classic horizontal overflow at ${viewport.width}px`);
    assert(layout.documentHeight <= layout.viewportHeight + 1, `classic should fit the viewport height at ${viewport.width}px`);
    assert(layout.workspace.width >= layout.viewportWidth - 40, `classic should use the available width at ${viewport.width}px`);
    assert(layout.grid.scrollWidth <= layout.grid.clientWidth + 1, `classic grid overflows at ${viewport.width}px`);
    assert(layout.explorer.width >= 180, `classic explorer is too narrow at ${viewport.width}px`);
    assertThreeColumnRatio([layout.explorer.width, layout.preview.width, layout.flow.width], `classic ${viewport.width}px`);
    assert(Math.max(layout.explorer.top, layout.preview.top, layout.flow.top) - Math.min(layout.explorer.top, layout.preview.top, layout.flow.top) < 1,
      `classic desktop panes should share one row at ${viewport.width}px`);
    assert(layout.workspace.bottom <= layout.footer.top + 1 && layout.footer.bottom <= layout.viewportHeight + 1,
      `classic panes should stay above the footer at ${viewport.width}px`);
  }

  await page.setViewportSize({ width: 960, height: 800 });
  const tabletLayout = await page.evaluate(() => {
    const explorer = document.querySelector(".classic-explorer-pane").getBoundingClientRect();
    const preview = document.querySelector(".classic-preview-pane").getBoundingClientRect();
    const flow = document.querySelector(".classic-flow-pane").getBoundingClientRect();
    const grid = document.querySelector(".classic-flow-grid");
    return {
      explorerTop: explorer.top, previewTop: preview.top, flowTop: flow.top,
      overflow: grid.scrollWidth > grid.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth,
      pageHeight: document.documentElement.scrollHeight, viewportHeight: window.innerHeight,
    };
  });
  assert.equal(tabletLayout.overflow, false, "classic tablet layout should not overflow");
  assert(Math.abs(tabletLayout.explorerTop - tabletLayout.flowTop) < 1 && tabletLayout.previewTop > tabletLayout.flowTop,
    "classic tablet preview should move below the authoring row");
  assert(tabletLayout.pageHeight <= tabletLayout.viewportHeight + 1, "classic tablet layout should fit the viewport");
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log("PASS 经典课程三栏布局：宽度比接近 1:3:1、宽屏铺满、桌面同高、平板重排且无页面溢出");

  await page.getByTestId("validate").click();
  assert.equal((await page.locator(".header-count").innerText()).trim(), "0 / 0");

  await page.waitForFunction(() => {
    const raw = localStorage.getItem("codequest-classic-draft-v1");
    if (!raw) return false;
    const record = JSON.parse(raw);
    return record.document?.course?.levelOrder?.includes("l01")
      && Object.keys(record.document.dialogues ?? {}).includes("d01");
  });
  const drafts = await page.evaluate(() => ({
    rpg: JSON.parse(localStorage.getItem("codequest-editor-draft-v1") ?? "null"),
    classic: JSON.parse(localStorage.getItem("codequest-classic-draft-v1") ?? "null"),
  }));
  assert(drafts.rpg?.bundle, "RPGJS draft must be preserved when editing classic mode");
  assert(drafts.classic.document.course.levelOrder.includes("l01"), "classic draft must keep the authored level");

  const exportedClassic = await exportMap();
  assert.equal(exportedClassic.schema, "codequest-classic-pack-1");
  for (const path of [
    "classic/course.json", "classic/levels/l01.json", "classic/dialogues/d01.json",
    "challenges/ch_first.json",
  ]) assert(exportedClassic.files[path], `classic export must contain ${path}`);
  assert(!Object.keys(exportedClassic.files).some((path) => /^(?:project\.json|maps\/|events\/|tilesets\/|judges\/|sealed\/)/.test(path)),
    "classic export must not contain RPGJS or judge files");
  const exportedChallenge = JSON.parse(exportedClassic.files["challenges/ch_first.json"]);
  assert(Array.isArray(exportedChallenge.testCases) && exportedChallenge.testCases.length > 0,
    "classic export must keep embedded test cases");
  assert(exportedChallenge.testCases.every((test) => ["public", "title", "hidden"].includes(test.visibility)),
    "classic test cases must carry a supported visibility");
  assert(JSON.parse(exportedClassic.files["classic/course.json"]).levelOrder.includes("l01"),
    "classic export must keep the authored level");
  const exportedDialogue = JSON.parse(exportedClassic.files["classic/dialogues/d01.json"]);
  assert.equal(exportedDialogue.nodes[0].text, "你好，冒险者");
  assert.equal(exportedDialogue.nodes[0].next, "n2", "deleting a node must preserve the original flow");
  assert(!exportedDialogue.nodes.some((node) => node.id === "n01"), "deleted node must not be exported");

  await page.getByTestId("publish").click();
  await page.getByTestId("classic-publish-dialog").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("classic-publish-dialog").innerText(), /api\/v1\/editor\/publish/);
  await page.getByTestId("classic-publish-close").click();
  await page.getByTestId("classic-publish-dialog").waitFor({ state: "detached" });
  assert.deepEqual(browserErrors, [], `classic pageerror: ${browserErrors.join("\n")}`);
  console.log("PASS 经典课程模式：独立草稿/关卡与对话编辑/校验/文件树导出/发布说明，无 pageerror");

  const classicSnapshotsBefore = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("codequest-classic-draft-v2:")).length);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("course-browser").innerText(), /本机草稿/);
  await page.locator('.course-list .course-open[data-testid^="local-draft-"]').first().waitFor({ state: "visible" });
  assert((await page.getByTestId("course-browser").getByText("当前打开").count()) >= 1,
    "course selector should mark the open local draft");
  await page.getByTestId("course-new-classic").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.waitForFunction((before) =>
    Object.keys(localStorage).filter((key) => key.startsWith("codequest-classic-draft-v2:")).length > before,
  classicSnapshotsBefore);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.locator('.course-list .course-open[data-testid^="local-draft-"]').first().waitFor({ state: "visible" });
  assert((await page.locator('.course-list .course-open[data-testid^="local-draft-"]').count()) >= 2,
    "creating a classic course must keep the previous local draft");
  const courseListItem = await page.locator('.course-list .course-open[data-testid^="local-draft-"]').first().evaluate((button) => {
    const strong = button.querySelector("strong");
    const small = button.querySelector("small");
    const buttonRect = button.getBoundingClientRect();
    if (!strong || !small) throw new Error("course item is missing title or metadata");
    return {
      textAlign: getComputedStyle(button).textAlign,
      strongLeft: strong.getBoundingClientRect().left,
      smallLeft: small.getBoundingClientRect().left,
      buttonLeft: buttonRect.left,
      buttonWidth: buttonRect.width,
    };
  });
  assert.equal(courseListItem.textAlign, "left", "course selector items must align text left");
  assert(Math.abs(courseListItem.strongLeft - courseListItem.smallLeft) < 1,
    "course title and metadata must share the same left edge");
  assert(courseListItem.strongLeft - courseListItem.buttonLeft < courseListItem.buttonWidth / 4,
    "course selector text must not be centered inside the button");
  assert.match(await page.getByTestId("course-browser").innerText(), /新建按关课程/);

  const draftsBeforeDelete = await page.locator('.course-list .course-open[data-testid^="local-draft-"]').count();
  const deletableDraft = page.locator('.course-list .course-open[data-testid^="local-draft-"]:not(.is-current)').first();
  const deletableTestId = await deletableDraft.getAttribute("data-testid");
  assert(deletableTestId, "course selector should expose a non-current local draft");
  const deletableDraftId = deletableTestId.slice("local-draft-".length);
  await page.getByTestId(`local-draft-delete-${deletableDraftId}`).click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("delete-course-cancel").click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "detached" });
  assert(await page.getByTestId(deletableTestId).isVisible(), "cancelling delete must keep the local draft");
  await page.getByTestId(`local-draft-delete-${deletableDraftId}`).click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("delete-course-confirm").click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "detached" });
  await page.getByTestId(deletableTestId).waitFor({ state: "detached" });
  assert.equal(await page.locator('.course-list .course-open[data-testid^="local-draft-"]').count(), draftsBeforeDelete - 1,
    "confirming delete must remove only the chosen local draft");
  await page.getByTestId("course-browser").waitFor({ state: "visible" });

  const currentDraft = page.locator('.course-list .course-open[data-testid^="local-draft-"].is-current').first();
  const currentDraftTestId = await currentDraft.getAttribute("data-testid");
  assert(currentDraftTestId, "course selector should still expose the open draft");
  const currentDraftId = currentDraftTestId.slice("local-draft-".length);
  await page.getByTestId(`local-draft-delete-${currentDraftId}`).click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("delete-course-confirm").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.waitForFunction((id) =>
    localStorage.getItem(`codequest-classic-draft-v2:${id}`) === null, currentDraftId);
  await page.waitForFunction(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("codequest-classic-draft-v2:")).length === 0);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId(currentDraftTestId).count(), 0,
    "deleted course must not reappear in the local draft list");
  assert.equal(await page.locator(".course-list-item .course-kind-classic").count(), 0,
    "deleting the last classic draft must not create a new classic snapshot automatically");
  assert.equal(await page.locator(".course-list-item .course-current").count(), 0,
    "the fresh unsaved course must not be marked as a persisted local draft");
  await page.getByTestId("course-selector-close").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });

  const classicDemoFiles = await readClassicDemoFiles();
  const deleteCalls = [];
  let courseDeleted = false;
  await page.route("**/api/v1/editor/courses**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "DELETE") {
      deleteCalls.push(path);
      courseDeleted = true;
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ deleted: true, courseId: "classic-demo" }),
      });
      return;
    }
    if (request.method() === "GET" && path === "/api/v1/editor/courses") {
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ courses: courseDeleted ? [] : [{
          id: "classic-demo", slug: "classic-demo", title: "第一行代码：JavaScript 四关挑战", version: "3",
          updatedAt: "2026-12-01T00:00:00.000Z", canEdit: true, status: "published", kind: "classic",
        }] }),
      });
      return;
    }
    if (request.method() === "GET" && path === "/api/v1/editor/courses/classic-demo") {
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          course: {
            id: "classic-demo", slug: "classic-demo", title: "第一行代码：JavaScript 四关挑战",
            version: "3", updatedAt: "2026-12-01T00:00:00.000Z", canEdit: true,
            status: "published", kind: "classic",
          },
          project: null,
          contentFiles: classicDemoFiles,
          media: [],
        }),
      });
      return;
    }
    await route.continue();
  });

  // Open a published course, then delete it while it is still the open course.
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.getByTestId("course-item-classic-demo").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    localStorage.getItem("codequest-classic-draft-v2:classic:classic-demo") !== null);
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  await page.getByTestId("local-draft-classic:classic-demo").waitFor({ state: "visible" });
  assert.match(await page.getByTestId("local-draft-classic:classic-demo").getAttribute("class") ?? "", /is-current/,
    "the opened published course should be the current draft before deletion");
  await page.getByTestId("course-delete-classic-demo").click();
  await page.getByTestId("delete-course-dialog").waitFor({ state: "visible" });
  await page.getByTestId("delete-course-confirm").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    localStorage.getItem("codequest-classic-draft-v2:classic:classic-demo") === null);
  assert.deepEqual(deleteCalls, ["/api/v1/editor/courses/classic-demo"],
    "deleting an open published course must call the editor DELETE endpoint");
  await page.getByTestId("course-list").click();
  await page.getByTestId("course-browser").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("course-item-classic-demo").count(), 0,
    "deleted published course must not reappear in the selector list");
  assert.equal(await page.getByTestId("local-draft-classic:classic-demo").count(), 0,
    "the deleted course's auto-saved local draft must be removed too");
  await page.getByTestId("course-selector-close").click();
  await page.getByTestId("course-browser").waitFor({ state: "detached" });
  console.log("PASS 课程选择器：可打开已发布课程并在打开状态下删除，服务端与本机草稿同步清理");

  await page.setViewportSize({ width: 390, height: 844 });
  overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "editor page overflows horizontally on a narrow viewport");
  assert.deepEqual(browserErrors, [], `browser errors: ${browserErrors.join("\n")}`);
  console.log("EDITOR_E2E_PASS: /editor draw/collision/event/export/import/i18n/theme/toolbar/assets/help/collapse/responsive");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
