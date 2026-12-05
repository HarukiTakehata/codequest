import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error 该维护脚本是 JavaScript，不生成声明文件。
import { verifyWebBuild } from "../../scripts/verify-web-build.mjs";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(adminHtml: string, editorHtml = adminHtml.replaceAll("/admin/", "/editor/").replace('content="admin"', 'content="editor"')) {
  const root = await mkdtemp("/tmp/opencode/codequest-web-build-");
  roots.push(root);
  await Promise.all([
    mkdir(join(root, "admin/assets"), { recursive: true }),
    mkdir(join(root, "editor/assets"), { recursive: true }),
    mkdir(join(root, "docs/assets/js"), { recursive: true }),
    mkdir(join(root, "docs/assets/css"), { recursive: true }),
    mkdir(join(root, "docs/guide/editor"), { recursive: true }),
    mkdir(join(root, "docs/en/guide/start"), { recursive: true }),
    mkdir(join(root, "docs/404"), { recursive: true }),
    mkdir(join(root, "docs/en/404"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(root, "admin/index.html"), adminHtml),
    writeFile(join(root, "editor/index.html"), editorHtml),
    writeFile(join(root, "admin/theme-init.js"), "document.documentElement.dataset.theme='light'"),
    writeFile(join(root, "editor/theme-init.js"), "document.documentElement.dataset.theme='light'"),
    writeFile(join(root, "docs/assets/js/main.js"), "console.log('docs')"),
    writeFile(join(root, "docs/assets/css/styles.css"), "body{}"),
    writeFile(join(root, "docs/index.html"), docsHtml),
    writeFile(join(root, "docs/guide/editor/index.html"), docsHtml),
    writeFile(join(root, "docs/en/guide/start/index.html"), docsHtml),
    writeFile(join(root, "docs/404/index.html"), docsHtml),
    writeFile(join(root, "docs/en/404/index.html"), docsHtml),
    writeFile(join(root, "_headers"), docsHeaders),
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
/docs/guide/editor/ /docs/guide/editor/ 200
/docs/assets/js/main.js /docs/assets/js/main.js 200
/docs/assets/css/styles.css /docs/assets/css/styles.css 200
/docs/en/* /docs/en/404/ 200
/docs/* /docs/404/ 200
`;

const docsHeaders = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'

# BEGIN generated docs security headers
/docs/*
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; frame-ancestors 'self'
# END generated docs security headers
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
    await rm(join(missingDeepLink, "docs/guide/editor/index.html"));
    await expect(verifyWebBuild(missingDeepLink)).rejects.toThrow(/guide\/editor\/index\.html/);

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

    const missingHeaders = await fixture(validHtml);
    await writeAssets(missingHeaders, "admin");
    await writeAssets(missingHeaders, "editor");
    await rm(join(missingHeaders, "_headers"));
    await expect(verifyWebBuild(missingHeaders)).rejects.toThrow(/_headers/);

    const dynamicAssetRule = await fixture(validHtml);
    await writeAssets(dynamicAssetRule, "admin");
    await writeAssets(dynamicAssetRule, "editor");
    await writeFile(join(dynamicAssetRule, "_redirects"), `${docsRedirects}/docs/assets/* /docs/assets/:splat 200\n`);
    await expect(verifyWebBuild(dynamicAssetRule)).rejects.toThrow(/动态 \/docs\/assets\/\*/);

    const missingAssetRule = await fixture(validHtml);
    await writeAssets(missingAssetRule, "admin");
    await writeAssets(missingAssetRule, "editor");
    await writeFile(join(missingAssetRule, "_redirects"), docsRedirects.replace("/docs/assets/css/styles.css /docs/assets/css/styles.css 200\n", ""));
    await expect(verifyWebBuild(missingAssetRule)).rejects.toThrow(/静态路由规则/);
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
    expect(config.assets.run_worker_first).toEqual(expect.arrayContaining(["/forgot", "/reset", "/preview/classic"]));
    expect(config.assets.run_worker_first).not.toContain("/docs");
    expect(config.assets.run_worker_first).not.toContain("/docs/*");
  });

  it("classic 编辑器构建不复制 Kenney 素材与媒体索引", async () => {
    const { readFileSync } = await import("node:fs");
    const viteConfig = readFileSync(new URL("../../apps/editor/vite.config.ts", import.meta.url), "utf8");
    expect(viteConfig).not.toContain("kenney");
    expect(viteConfig).not.toContain("media-index");
    expect(viteConfig).not.toContain("closeBundle");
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
    expect(headers).toContain("/java/worker-java.js");
    const headerRules = headers.split("\n").filter((line) => line.startsWith("/"));
    expect(headerRules.every((rule) => (rule.match(/\*/g)?.length ?? 0) <= 1),
      "Wrangler header rules allow at most one wildcard").toBe(true);
    expect(headers).toContain("script-src 'self' 'unsafe-eval'");
    expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
    expect(headers).toContain("Cache-Control: no-cache");
    expect(headers).toContain("Permissions-Policy: camera=(), microphone=(), geolocation=()");

    // Workers merge every matching _headers rule. Without an explicit detach,
    // the global strict CSP is sent alongside the worker CSP and still blocks eval.
    const workerRules = headers.split(/\n(?=\/)/).filter((block) => block.startsWith("/assets/") && block.includes("worker-"));
    expect(workerRules).toHaveLength(5);
    for (const block of workerRules) {
      expect(block).toContain("! Content-Security-Policy");
      expect(block.match(/\n  Content-Security-Policy:/g)).toHaveLength(1);
    }
  });

  it("构建产物中的 c2w worker 不残留跨源或裸 comlink 引用", async () => {
    const { existsSync, readdirSync, readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { resolve } = await import("node:path");
    const workerPattern = /^(?:ring-buffer-worker|vm-worker)-.*\.js$/;
    for (const relative of ["apps/web/dist/assets", "apps/web/dist/editor/assets"]) {
      const directory = fileURLToPath(new URL(`../../${relative}`, import.meta.url));
      if (!existsSync(directory)) continue;
      for (const file of readdirSync(directory)) {
        if (!workerPattern.test(file)) continue;
        const source = readFileSync(resolve(directory, file), "utf8");
        expect(source, file).not.toContain("src/comlink");
        expect(source, file).not.toMatch(/from\s*["']comlink["']/);
        expect(source, file).not.toMatch(/import\s*\(\s*["']comlink["']\s*\)/);
      }
    }
  });

  it("c2w worker 的 comlink 引用变体统一改写为同源 vendor 路径", async () => {
    const { patchC2wWorkerSource } = await import("../../scripts/c2w-browser-assets.mjs");
    const expected = "/vendor/comlink/comlink.mjs";
    for (const source of [
      'import * as Comlink from "comlink";',
      'import * as Comlink from "/src/comlink.ts";',
      'import * as Comlink from "https://example.test/src/comlink.ts";',
      'const comlink = await import("comlink");',
      'import "/src/comlink.ts";',
    ]) {
      expect(patchC2wWorkerSource(source), source).toContain(expected);
      expect(patchC2wWorkerSource(source), source).not.toContain("src/comlink");
    }
    // 已指向 vendor 的引用与 comlink.mjs 自身不能被再次改写。
    const vendored = 'import * as Comlink from "/vendor/comlink/comlink.mjs";';
    expect(patchC2wWorkerSource(vendored)).toBe(vendored);
    const unrelated = 'const name = "comlink.mjs";';
    expect(patchC2wWorkerSource(unrelated)).toBe(unrelated);
  });

  it("学习端 HTML 与字体全部自托管，构建产物不引用外部 CDN", async () => {
    const { existsSync, readFileSync } = await import("node:fs");
    const html = readFileSync(new URL("../../apps/web/index.html", import.meta.url), "utf8");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain("fonts.googleapis.com");
    // 主题脚本已内联（CSP hash 放行），不再为首帧额外发一个脚本请求。
    expect(html).toContain('localStorage.getItem("ui-theme")');
    expect(html).not.toContain('src="/theme-init.js"');
    for (const asset of [
      "apps/web/public/theme-init.js",
      "apps/web/public/fonts/quicksand-latin.woff2",
      "apps/web/public/fonts/quicksand-latin-ext.woff2",
      "apps/web/public/fonts/jetbrains-mono-latin.woff2",
      "apps/web/public/fonts/jetbrains-mono-latin-ext.woff2",
    ]) {
      expect(existsSync(new URL(`../../${asset}`, import.meta.url)), asset).toBe(true);
    }
    const fonts = readFileSync(new URL("../../apps/web/src/fonts.css", import.meta.url), "utf8");
    expect(fonts).not.toMatch(/https?:\/\//);
    expect(fonts.match(/url\("\/fonts\/[^"]+\.woff2"\)/g)).toHaveLength(4);

    const built = new URL("../../apps/web/dist/index.html", import.meta.url);
    if (existsSync(built)) {
      const output = readFileSync(built, "utf8");
      expect(output).not.toMatch(/(?:src|href)=["']https?:\/\//);
      expect(output).not.toContain("fonts.googleapis.com");
    }
  });
});
