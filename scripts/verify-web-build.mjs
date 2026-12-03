#!/usr/bin/env node
// Fail before deployment when embedded admin/editor HTML references missing assets.
import { lstat, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

function inside(root, target) {
  return target === root || target.startsWith(`${root}${sep}`);
}

async function verifyEmbeddedApp(root, app) {
  const label = app === "admin" ? "管理面板" : "地图编辑器";
  const htmlPath = resolve(root, `${app}/index.html`);
  const html = await readFile(htmlPath, "utf8");
  if (!html.includes(`name="codequest-app" content="${app}"`)) {
    throw new Error(`apps/web/dist/${app}/index.html 不是${label}产物`);
  }

  const references = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((value) => value.startsWith("/") && /\.(?:js|css)(?:[?#]|$)/.test(value));
  if (references.length === 0) throw new Error(`${label} HTML 未引用任何 /${app} 资源`);

  const checked = [];
  let themeInit = false;
  for (const reference of references) {
    // 首帧主题脚本来自 public/，由 Vite 按 base 改写，因此位于应用根目录而非 assets/。
    const isThemeInit = reference === `/${app}/theme-init.js`;
    if (!isThemeInit && !reference.startsWith(`/${app}/assets/`)) {
      throw new Error(`${label}资源必须位于 /${app}/assets/：${reference}`);
    }
    const relative = reference.slice(1);
    const target = resolve(root, relative);
    if (!inside(root, target)) throw new Error(`${label}资源路径逃逸：${reference}`);
    let info;
    try {
      info = await lstat(target);
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`${label}资源缺失：${reference}`);
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`${label}资源不是普通文件：${reference}`);
    if (isThemeInit) {
      const tag = html.match(new RegExp(`<script\\b[^>]*src="/${app}/theme-init\\.js"[^>]*>`))?.[0] ?? "";
      if (/\btype\s*=\s*["']module["']/.test(tag)) {
        throw new Error(`${label}主题脚本必须是同步经典脚本，以保证首帧前生效`);
      }
      themeInit = true;
    } else {
      checked.push({ reference, bytes: info.size });
    }
  }

  if (!checked.some((item) => item.reference.endsWith(".js"))) {
    throw new Error(`${label} HTML 缺少 JS 引用`);
  }
  if (!checked.some((item) => item.reference.endsWith(".css"))) {
    throw new Error(`${label} HTML 缺少 CSS 引用`);
  }
  if (!themeInit) throw new Error(`${label} HTML 缺少 /${app}/theme-init.js 首帧主题脚本`);
  return checked;
}

async function verifyDocsBuild(root) {
  const docsRoot = resolve(root, "docs");
  const entryPath = resolve(docsRoot, "index.html");
  const deepPath = resolve(docsRoot, "editor/map/index.html");
  const englishPath = resolve(docsRoot, "en/guide/start/index.html");
  // Read the entry first so a missing docs tree always reports its root cause.
  const entry = await readFile(entryPath, "utf8");
  const [deep, english, redirects, notFound, englishNotFound] = await Promise.all([
    readFile(deepPath, "utf8"),
    readFile(englishPath, "utf8"),
    readFile(resolve(root, "_redirects"), "utf8"),
    readFile(resolve(docsRoot, "404/index.html"), "utf8"),
    readFile(resolve(docsRoot, "en/404/index.html"), "utf8"),
  ]);
  for (const [label, html] of [["/docs/", entry], ["/docs/editor/map/", deep], ["/docs/en/guide/start/", english]]) {
    if (!html.includes('id="__docusaurus"')) throw new Error(`Docusaurus HTML 标记缺失：${label}`);
  }
  for (const html of [notFound, englishNotFound]) {
    if (!html.includes('id="__docusaurus"')) throw new Error("Docusaurus 404 产物标记缺失");
  }
  for (const rule of [
    "/docs/editor/map/ /docs/editor/map/ 200",
    "/docs/en/* /docs/en/404/ 200",
    "/docs/* /docs/404/ 200",
  ]) {
    if (!redirects.split("\n").includes(rule)) throw new Error(`Docusaurus Static Assets 路由规则缺失：${rule}`);
  }
  if (redirects.indexOf("/docs/en/*") > redirects.lastIndexOf("/docs/*")) {
    throw new Error("Docusaurus 英文 404 规则必须先于中文通配规则");
  }

  const references = [...new Set([...entry.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((value) => value.startsWith("/docs/") && /\.(?:js|css|svg|png|woff2?|ttf|wasm|json)(?:[?#]|$)/.test(value)))];
  if (!references.some((reference) => reference.endsWith(".js"))) {
    throw new Error("Docusaurus 首页缺少 JS 引用");
  }
  if (!references.some((reference) => reference.endsWith(".css"))) {
    throw new Error("Docusaurus 首页缺少 CSS 引用");
  }

  const checked = [];
  for (const reference of references) {
    const target = resolve(root, reference.slice(1));
    if (!inside(docsRoot, target)) throw new Error(`Docusaurus 资源路径逃逸：${reference}`);
    let info;
    try {
      info = await lstat(target);
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Docusaurus 资源缺失：${reference}`);
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Docusaurus 资源不是普通文件：${reference}`);
    checked.push({ reference, bytes: info.size });
  }
  return checked;
}

async function verifyEditorMedia(root) {
  const indexPath = resolve(root, "editor/assets/media-index.json");
  let index;
  try {
    index = JSON.parse(await readFile(indexPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") throw new Error(`地图编辑器素材索引缺失：editor/assets/media-index.json（检查 apps/editor 的构建插件与仓库 assets/）`);
    throw new Error(`地图编辑器素材索引不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  if (index?.version !== 1 || !Array.isArray(index.assets) || !Array.isArray(index.packs)) {
    throw new Error("地图编辑器素材索引结构不符合 media-index v1 契约");
  }
  const sample = index.assets.find((asset) => typeof asset?.path === "string" && asset.path.startsWith("assets/kenney/"));
  if (!sample) throw new Error("地图编辑器素材索引没有 kenney 素材条目");
  // mediaUrl() drops the "assets/" prefix before resolving against document.baseURI.
  const mediaRoot = resolve(root, "editor/kenney");
  const samplePath = resolve(mediaRoot, sample.path.slice("assets/kenney/".length));
  if (!inside(mediaRoot, samplePath)) throw new Error(`地图编辑器素材路径逃逸：${sample.path}`);
  try {
    if (!(await lstat(samplePath)).isFile()) throw new Error("not a file");
  } catch (error) {
    throw new Error(`课程编辑器素材文件缺失：${sample.path}（${error instanceof Error ? error.message : String(error)}）`);
  }
  return { index: indexPath, assets: index.assets.length, samplePath };
}

export async function verifyWebBuild(distRoot = resolve(repositoryRoot, "apps/web/dist")) {
  const root = resolve(distRoot);
  const [admin, editor, docs, media] = await Promise.all([
    verifyEmbeddedApp(root, "admin"),
    verifyEmbeddedApp(root, "editor"),
    verifyDocsBuild(root),
    verifyEditorMedia(root),
  ]);
  if (media.index) console.log(`地图编辑器素材索引已就绪：${media.assets} 条媒体记录。`);
  console.log(`Docusaurus 文档站校验通过：首页、英文页、编辑器深链接、双语 404 隔离规则与 ${docs.length} 个引用资源存在。`);
  return [...admin, ...editor, ...docs];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyWebBuild().then(
    (assets) => console.log(`构建校验通过：admin/editor/docs 共 ${assets.length} 个 HTML 引用资源存在。`),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
