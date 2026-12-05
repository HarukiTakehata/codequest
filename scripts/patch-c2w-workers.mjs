#!/usr/bin/env node
// @webvirt/c2w 的 worker 被 Vite 作为原始资产输出，保留裸模块名 comlink /
// @bjorn3/browser_wasi_shim；module worker 没有 import map，必须改写成可访问的绝对 URL。
import { cpSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { instrumentC2wWorkerCache, instrumentC2wWorkerProgress, patchC2wWorkerSource } from "./c2w-browser-assets.mjs";

const root = process.cwd();
const dist = resolve(root, "apps/web/dist");
if (!existsSync(dist)) {
  console.error("请先构建前端 (npm run build:web)");
  process.exit(1);
}

const vendor = resolve(dist, "vendor");
const runtimeBytes = statSync(resolve(root, "runtime/cq-dev-shell.wasm.zst")).size;
mkdirSync(vendor, { recursive: true });
cpSync(resolve(root, "node_modules/comlink/dist/esm"), resolve(vendor, "comlink"), { recursive: true, force: true });
// 与 @webvirt/c2w 的实际依赖保持一致；根目录可能安装了另一个 shim 版本。
cpSync(resolve(root, "node_modules/@webvirt/c2w/node_modules/@bjorn3/browser_wasi_shim/dist"), resolve(vendor, "browser_wasi_shim"), { recursive: true, force: true });

let patched = 0;
const workerQueries = new Map();
const assetDirectories = [resolve(dist, "assets"), resolve(dist, "editor/assets")]
  .filter((directory) => existsSync(directory));
for (const directory of assetDirectories) {
  for (const file of readdirSync(directory)) {
    if (!/^(ring-buffer-worker|vm-worker)-.*\.js$/.test(file)) continue;
    const path = resolve(directory, file);
    let source = readFileSync(path, "utf8");
    const workerPatched = patchC2wWorkerSource(source);
    let changed = workerPatched !== source;
    source = file.startsWith("vm-worker-")
      ? await instrumentC2wWorkerCache(workerPatched, { root })
      : workerPatched;
    if (source !== workerPatched) changed = true;
    source = file.startsWith("vm-worker-")
      ? instrumentC2wWorkerProgress(source, { totalBytes: runtimeBytes })
      : source;
    if (source !== workerPatched) changed = true;
    if (changed) { writeFileSync(path, source); patched++; console.log(`patched ${file}`); }
    workerQueries.set(file, createHash("sha256").update(source).digest("hex").slice(0, 8));
  }
}
// c2w 上游把 worker URL 的 ?hash= 固定写死；patch 后内容已变，必须同步替换查询参数，
// 否则浏览器会继续命中旧 worker 的 immutable 缓存。
for (const directory of assetDirectories) {
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".js"))) {
    const path = resolve(directory, file);
    const source = readFileSync(path, "utf8");
    const updated = source.replace(
      /((?:ring-buffer-worker|vm-worker)-[A-Za-z0-9_-]+\.js)\?hash=[a-f0-9]+/g,
      (match, worker) => {
        const hash = workerQueries.get(worker);
        return hash ? `${worker}?hash=${hash}` : match;
      },
    );
    if (updated !== source) writeFileSync(path, updated);
  }
}
// 硬校验：任何未改写的 comlink 引用都会在 module worker 中解析失败，
// 构建必须直接失败，不能把坏 worker 上传到线上。
const forbidden = [
  { label: "src/comlink", test: /src\/comlink/ },
  { label: 'from "comlink"', test: /from\s*["']comlink["']/ },
  { label: 'import("comlink")', test: /import\s*\(\s*["']comlink["']\s*\)/ },
  { label: 'import "comlink"', test: /import\s*["']comlink["']/ },
];
const offenders = [];
for (const directory of assetDirectories) {
  for (const file of readdirSync(directory)) {
    if (!/^(ring-buffer-worker|vm-worker)-.*\.js$/.test(file)) continue;
    const path = resolve(directory, file);
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      for (const rule of forbidden) {
        if (rule.test.test(line)) offenders.push({ file: path, line: index + 1, rule: rule.label, text: line.trim() });
      }
    }
  }
}
if (offenders.length > 0) {
  console.error("c2w worker 仍包含无法在浏览器解析的 comlink 引用：");
  for (const offender of offenders) {
    console.error(`  ${offender.file}:${offender.line} [${offender.rule}] ${offender.text}`);
  }
  process.exit(1);
}
console.log(`c2w workers patched: ${patched}`);
