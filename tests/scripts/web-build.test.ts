import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error 该维护脚本是 JavaScript，不生成声明文件。
import { verifyWebBuild } from "../../scripts/verify-web-build.mjs";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const mediaIndex = {
  version: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  packs: [{ id: "test", name: "Test", license: "CC0-1.0", source: "test", homepage: "", zipSha256: "a".repeat(64) }],
  assets: [{ id: "test/tile", kind: "tile", path: "assets/kenney/test/tile.png", mime: "image/png", sha256: "b".repeat(64), pack: "test", license: "CC0-1.0", tags: [], width: 1, height: 1 }],
};

async function fixture(adminHtml: string, editorHtml = adminHtml.replaceAll("/admin/", "/editor/").replace('content="admin"', 'content="editor"')) {
  const root = await mkdtemp("/tmp/opencode/codequest-web-build-");
  roots.push(root);
  await Promise.all([
    mkdir(join(root, "admin/assets"), { recursive: true }),
    mkdir(join(root, "editor/assets"), { recursive: true }),
    mkdir(join(root, "editor/kenney/test"), { recursive: true }),
    mkdir(join(root, "docs/assets/js"), { recursive: true }),
    mkdir(join(root, "docs/assets/css"), { recursive: true }),
    mkdir(join(root, "docs/editor/map"), { recursive: true }),
    mkdir(join(root, "docs/en/guide/start"), { recursive: true }),
    mkdir(join(root, "docs/404"), { recursive: true }),
    mkdir(join(root, "docs/en/404"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(root, "admin/index.html"), adminHtml),
    writeFile(join(root, "editor/index.html"), editorHtml),
    writeFile(join(root, "admin/theme-init.js"), "document.documentElement.dataset.theme='light'"),
    writeFile(join(root, "editor/theme-init.js"), "document.documentElement.dataset.theme='light'"),
    writeFile(join(root, "editor/assets/media-index.json"), JSON.stringify(mediaIndex)),
    writeFile(join(root, "editor/kenney/test/tile.png"), "png"),
    writeFile(join(root, "docs/assets/js/main.js"), "console.log('docs')"),
    writeFile(join(root, "docs/assets/css/styles.css"), "body{}"),
    writeFile(join(root, "docs/index.html"), docsHtml),
    writeFile(join(root, "docs/editor/map/index.html"), docsHtml),
    writeFile(join(root, "docs/en/guide/start/index.html"), docsHtml),
    writeFile(join(root, "docs/404/index.html"), docsHtml),
    writeFile(join(root, "docs/en/404/index.html"), docsHtml),
    writeFile(join(root, "_redirects"), docsRedirects),
  ]);
  return root;
}

const validHtml = `<!doctype html>
<meta name="codequest-app" content="admin">
<script src="/admin/theme-init.js"></script>
<script type="module" src="/admin/assets/app.js"></script>
<link rel="stylesheet" href="/admin/assets/app.css">`;

const docsHtml = `<!doctype html><div id="__docusaurus"></div>
<script src="/docs/assets/js/main.js"></script>
<link rel="stylesheet" href="/docs/assets/css/styles.css">`;

const docsRedirects = `/docs /docs/ 307
/docs/editor/map/ /docs/editor/map/ 200
/docs/en/* /docs/en/404/ 200
/docs/* /docs/404/ 200
`;

async function writeAssets(root: string, app: "admin" | "editor") {
  await Promise.all([
    writeFile(join(root, app, "assets/app.js"), `console.log('${app}')`),
    writeFile(join(root, app, "assets/app.css"), "body{}"),
  ]);
}

describe("admin/editor 嵌入产物上传前校验", () => {
  it("HTML 引用的 JS/CSS 都存在时同时通过 admin 与 editor 校验", async () => {
    const root = await fixture(validHtml);
    await writeAssets(root, "admin");
    await writeAssets(root, "editor");
    const assets: Array<{ reference: string; bytes: number }> = await verifyWebBuild(root);
    expect(assets.map((asset) => asset.reference)).toEqual([
      "/admin/assets/app.js",
      "/admin/assets/app.css",
      "/editor/assets/app.js",
      "/editor/assets/app.css",
      "/docs/assets/js/main.js",
      "/docs/assets/css/styles.css",
    ]);
    expect(assets.every((asset) => asset.bytes > 0)).toBe(true);
  });

  it("任一应用缺少 CSS 或 JS 时拒绝，避免部署出打不开的内嵌应用", async () => {
    for (const app of ["admin", "editor"] as const) {
      const missingCss = await fixture(validHtml);
      await writeAssets(missingCss, app === "admin" ? "editor" : "admin");
      await writeFile(join(missingCss, app, "assets/app.js"), "console.log('app')");
      await expect(verifyWebBuild(missingCss)).rejects.toThrow(`/${app}/assets/app.css`);

      const missingJs = await fixture(validHtml);
      await writeAssets(missingJs, app === "admin" ? "editor" : "admin");
      await writeFile(join(missingJs, app, "assets/app.css"), "body{}");
      await expect(verifyWebBuild(missingJs)).rejects.toThrow(`/${app}/assets/app.js`);
    }
  });

  it("首帧主题脚本必须按 base 引用且文件存在，不能改成 module 延后执行", async () => {
    for (const app of ["admin", "editor"] as const) {
      const root = await fixture(validHtml);
      await writeAssets(root, "admin");
      await writeAssets(root, "editor");
      const htmlPath = join(root, app, "index.html");
      const html = await readFile(htmlPath, "utf8");

      await rm(join(root, app, "theme-init.js"));
      await expect(verifyWebBuild(root)).rejects.toThrow(`/${app}/theme-init.js`);
      await writeFile(join(root, app, "theme-init.js"), "document.documentElement.dataset.theme='light'");

      await writeFile(htmlPath, html.replace('<script src="/', '<script type="module" src="/'));
      await expect(verifyWebBuild(root)).rejects.toThrow("主题脚本必须是同步经典脚本");
      await writeFile(htmlPath, html);

      await writeFile(htmlPath, html.replace(`/${app}/theme-init.js`, "/theme-init.js"));
      await expect(verifyWebBuild(root)).rejects.toThrow("资源必须位于");
    }
  });

  it("拒绝根路径 /assets 引用和错误应用标记", async () => {
    for (const app of ["admin", "editor"] as const) {
      const wrongBase = await fixture(validHtml);
      await writeAssets(wrongBase, "admin");
      await writeAssets(wrongBase, "editor");
      const htmlPath = join(wrongBase, app, "index.html");
      const html = await readFile(htmlPath, "utf8");
      await writeFile(htmlPath, html.replaceAll(`/${app}/assets/`, "/assets/"));
      await expect(verifyWebBuild(wrongBase)).rejects.toThrow(`必须位于 /${app}/assets/`);

      const wrongApp = await fixture(validHtml);
      await writeAssets(wrongApp, "admin");
      await writeAssets(wrongApp, "editor");
      await writeFile(join(wrongApp, app, "index.html"), (await readFile(join(wrongApp, app, "index.html"), "utf8")).replace(`content="${app}"`, 'content="web"'));
      await expect(verifyWebBuild(wrongApp)).rejects.toThrow("不是");
    }
  });

  it("编辑器素材索引或索引引用的素材缺失时拒绝部署", async () => {
    const missingIndex = await fixture(validHtml);
    await writeAssets(missingIndex, "admin");
    await writeAssets(missingIndex, "editor");
    await rm(join(missingIndex, "editor/assets/media-index.json"));
    await expect(verifyWebBuild(missingIndex)).rejects.toThrow("editor/assets/media-index.json");

    const brokenIndex = await fixture(validHtml);
    await writeAssets(brokenIndex, "admin");
    await writeAssets(brokenIndex, "editor");
    await writeFile(join(brokenIndex, "editor/assets/media-index.json"), "{");
    await expect(verifyWebBuild(brokenIndex)).rejects.toThrow("不是合法 JSON");

    const missingMedia = await fixture(validHtml);
    await writeAssets(missingMedia, "admin");
    await writeAssets(missingMedia, "editor");
    await rm(join(missingMedia, "editor/kenney/test/tile.png"));
    await expect(verifyWebBuild(missingMedia)).rejects.toThrow("地图编辑器素材文件缺失");
  });

  it("缺少 editor 嵌入目录时失败，不允许只校验 admin", async () => {
    const root = await fixture(validHtml);
    await writeAssets(root, "admin");
    await rm(join(root, "editor"), { recursive: true, force: true });
    await expect(verifyWebBuild(root)).rejects.toThrow();
  });

  it("Docusaurus 首页、深链接、英文页、404 路由或引用资源缺失时拒绝部署", async () => {
    const missingDocs = await fixture(validHtml);
    await writeAssets(missingDocs, "admin");
    await writeAssets(missingDocs, "editor");
    await rm(join(missingDocs, "docs"), { recursive: true });
    await expect(verifyWebBuild(missingDocs)).rejects.toThrow(/docs\/index\.html/);

    const missingDeepLink = await fixture(validHtml);
    await writeAssets(missingDeepLink, "admin");
    await writeAssets(missingDeepLink, "editor");
    await rm(join(missingDeepLink, "docs/editor/map/index.html"));
    await expect(verifyWebBuild(missingDeepLink)).rejects.toThrow(/editor\/map\/index\.html/);

    const missingCss = await fixture(validHtml);
    await writeAssets(missingCss, "admin");
    await writeAssets(missingCss, "editor");
    await rm(join(missingCss, "docs/assets/css/styles.css"));
    await expect(verifyWebBuild(missingCss)).rejects.toThrow("/docs/assets/css/styles.css");

    const missingRedirects = await fixture(validHtml);
    await writeAssets(missingRedirects, "admin");
    await writeAssets(missingRedirects, "editor");
    await rm(join(missingRedirects, "_redirects"));
    await expect(verifyWebBuild(missingRedirects)).rejects.toThrow(/_redirects/);
  });

  it("Wrangler 在 deploy/dev 前执行完整构建、监听 docs/editor，并让 Worker 先处理 /editor", async () => {
    const { readFileSync } = await import("node:fs");
    const config = JSON.parse(readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    expect(config.build).toMatchObject({ command: "npm run build" });
    expect(config.build.watch_dir).toEqual(expect.arrayContaining([
      "./src", "./apps/web/src", "./apps/web/public", "./apps/admin/src", "./apps/admin/public",
      "./apps/editor/src", "./apps/editor/public", "./apps/docs/docs", "./apps/docs/i18n",
      "./apps/docs/src", "./apps/docs/static", "./apps/docs/docusaurus.config.ts", "./apps/docs/sidebars.ts",
      "./apps/docs/package.json", "./packages",
    ]));
    expect(config.build.watch_dir).not.toContain("./apps/docs");
    expect(config.assets.run_worker_first).toEqual(expect.arrayContaining(["/editor", "/editor/*"]));
    expect(config.assets.run_worker_first).not.toContain("/docs");
    expect(config.assets.run_worker_first).not.toContain("/docs/*");
  });

  it("根构建只生成统一内嵌产物，Vite 嵌入 base 与输出目录正确", async () => {
    const { readFileSync } = await import("node:fs");
    const rootPackage = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    expect(rootPackage.scripts["dev:editor"]).toContain("@codequest/editor");
    expect(rootPackage.scripts["build:admin"]).toContain("@codequest/admin run build:embedded");
    expect(rootPackage.scripts["build:editor"]).toContain("@codequest/editor run build:embedded");
    expect(rootPackage.scripts["build:admin:embedded"]).toBeUndefined();
    expect(rootPackage.scripts["build:editor:embedded"]).toBeUndefined();
    expect(rootPackage.scripts.build).toContain("build:admin");
    expect(rootPackage.scripts.build).toContain("build:editor");
    expect(rootPackage.scripts.build).not.toContain("package-admin");
    expect(rootPackage.scripts.build).toContain("build:docs");
    expect(rootPackage.scripts["test:admin"]).toContain("build:admin");
    expect(rootPackage.scripts["test:editor"]).toContain("build:editor");
    expect(rootPackage.scripts["build:docs"]).toContain("@codequest/docs");
    expect(rootPackage.scripts["serve:docs"]).toContain("@codequest/docs");
    expect(rootPackage.scripts.typecheck).toContain("@codequest/editor");
    expect(rootPackage.scripts.typecheck).toContain("@codequest/docs");

    const editorPackage = JSON.parse(readFileSync(new URL("../../apps/editor/package.json", import.meta.url), "utf8"));
    expect(editorPackage.scripts["build:embedded"]).toContain("VITE_EDITOR_BASE=/editor/");
    const viteConfig = readFileSync(new URL("../../apps/editor/vite.config.ts", import.meta.url), "utf8");
    expect(viteConfig).toContain('base: process.env.VITE_EDITOR_BASE || "/"');
    expect(viteConfig).toContain('"../../apps/web/dist/editor"');
    expect(readFileSync(new URL("../../apps/editor/index.html", import.meta.url), "utf8")).toContain('name="codequest-app" content="editor"');
  });

  it("静态资源排除开发文件与嵌套元文件，admin/editor 资源安全头保持可用", async () => {
    const { readFileSync } = await import("node:fs");
    const ignore = readFileSync(new URL("../../apps/web/public/.assetsignore", import.meta.url), "utf8");
    expect(ignore).toContain("**/*.map");
    expect(ignore).toContain("**/*.d.ts");
    expect(ignore).toContain("**/*.tsbuildinfo");
    expect(ignore).toContain("admin/_headers");
    expect(ignore).toContain("admin/_redirects");
    expect(ignore).toContain("editor/_headers");
    expect(ignore).toContain("editor/_redirects");

    const headers = readFileSync(new URL("../../apps/web/public/_headers", import.meta.url), "utf8");
    expect(headers).toContain("/admin/assets/*");
    expect(headers).toContain("/editor/assets/*");
    expect(headers).toContain("/assets/worker-:hash.js");
    expect(headers).toContain("/assets/vm-worker-:hash.js");
    expect(headers).toContain("/assets/ring-buffer-worker-:hash.js");
    expect(headers).toContain("/assets/online-worker-:hash.js");
    expect(headers).toContain("/assets/monaco-editor.worker-:hash.js");
    const headerRules = headers.split("\n").filter((line) => line.startsWith("/"));
    expect(headerRules.every((rule) => (rule.match(/\*/g)?.length ?? 0) <= 1),
      "Wrangler header rules allow at most one wildcard").toBe(true);
    expect(headers).toContain("script-src 'self' 'unsafe-eval'");
    expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
    expect(headers).toContain("Cache-Control: no-cache");
    expect(headers).toContain("Permissions-Policy: camera=(), microphone=(), geolocation=()");
  });
});
