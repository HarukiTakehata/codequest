#!/usr/bin/env node
// Browser acceptance: classic c2w course -> terminal -> stdio + runtimeChecks verdict.
// Usage: C2W_BROWSER=/path/to/chromium node scripts/test-classic-c2w.mjs [raw.wasm]
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { build } from "esbuild";
import { readFile, mkdir, stat, writeFile } from "node:fs/promises";
import { createReadStream, existsSync, openSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { loadC2wBrowserWorkerAssets } from "./c2w-browser-assets.mjs";

const root = process.cwd();
const tmp = "/tmp/opencode/classic-c2w-test";
const wasmZst = resolve(root, "runtime/cq-dev-shell.wasm.zst");
const rawArg = process.argv[2] ?? process.env.C2W_CLASSIC_WASM;
const wasm = rawArg ? resolve(rawArg) : resolve(tmp, "cq.wasm");
await mkdir(tmp, { recursive: true });
if (!rawArg && !existsSync(wasm)) {
  console.log("decompressing shell runtime...");
  spawnSync("zstd", ["-d", "-c", wasmZst], { stdio: ["ignore", openSync(wasm, "w"), "inherit"] });
}
const wasmStat = await stat(wasm);
const assets = await loadC2wBrowserWorkerAssets(root, { totalBytes: wasmStat.size });
const tcpipWasm = await readFile(resolve(root, "node_modules/tcpip/tcpip.wasm"));

const entry = `
import React from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@codequest/i18n";
import { ThemeProvider } from "./apps/web/src/theme/ThemeProvider.tsx";
import { ClassicCoursePage } from "./apps/web/src/components/ClassicCoursePage.tsx";
import { createStarterClassic, setC2wMode, updateLevel } from "./apps/editor/src/classic/model.ts";
import { serializeClassic } from "./apps/editor/src/classic/serialize.ts";
import { parseClassicPreviewPack } from "./apps/web/src/classic-preview-data.ts";

const waitFor = async (check, timeout = 120000) => {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error("timed out waiting for UI");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

window.runClassicC2wTest = async () => {
  let doc = createStarterClassic();
  doc = updateLevel(doc, "l_intro", { dialogue: {} });
  doc = setC2wMode(doc, true);
  const challengeId = "ch_first";
  const challenge = JSON.parse(doc.files["challenges/" + challengeId + ".json"]);
  challenge.title = "c2w console + port";
  challenge.testCases = [{ id: "t1", name: "console", stdin: "", expected: "200 OK\\n", mode: "eol", visibility: "public" }];
  challenge.c2w = {
    command: ["sh", "-c", "printf '200 OK\\\\n'"],
    runtimeChecks: [{ id: "c_port", name: "Inspector port", check: { kind: "port-listening", port: 8123, protocol: "tcp" } }],
  };
  doc.files["challenges/" + challengeId + ".json"] = JSON.stringify(challenge, null, 2);

  const parsed = parseClassicPreviewPack(serializeClassic(doc));
  if (!parsed.data) throw new Error(parsed.error ?? "preview failed");
  const data = parsed.data;
  const preview = { version: 1, outline: data.outline, levels: data.levels, mediaUrls: data.mediaUrls };
  const host = document.getElementById("root");
  createRoot(host).render(
    React.createElement(I18nProvider, { initialLocale: "zh" },
      React.createElement(ThemeProvider, null,
        React.createElement(ClassicCoursePage, {
          course: data.course,
          levelId: "l_intro",
          onBack: () => {},
          onLevelChange: () => {},
          preview,
        }),
      ),
    ),
  );

  await waitFor(() => document.querySelector('[data-testid="classic-c2w-terminal"]'));
  console.log("terminal mounted");
  const run = await waitFor(() => {
    const button = document.querySelector('[data-testid="classic-run"]');
    return button && !button.disabled ? button : null;
  });
  if (document.querySelector(".monaco-editor")) throw new Error("Monaco editor is still rendered");
  console.log("run enabled");
  run.click();

  const checks = await waitFor(() => document.querySelector('[data-testid="classic-c2w-checks"]')
    || document.querySelector('.form-message.form-error'), 30000);
  if (!checks.matches('[data-testid="classic-c2w-checks"]')) {
    return { failed: true, errorText: checks.textContent, body: document.body.textContent.slice(0, 1200) };
  }
  const checksText = checks.textContent ?? "";
  if (!checksText.includes("Inspector port")) throw new Error("runtime check name missing");

  const submit = await waitFor(() => {
    const button = document.querySelector('[data-testid="classic-submit"]');
    return button && !button.disabled ? button : null;
  });
  submit.click();
  await waitFor(() => document.body.textContent.includes("关卡已完成"), 30000);
  return { checksText, completed: true, body: document.body.textContent.slice(0, 500) };
};
`;

const built = await build({
  stdin: { contents: entry, resolveDir: root, loader: "tsx" },
  bundle: true, format: "esm", platform: "browser", target: "es2022",
  external: ["fs", "stream"], write: false, outfile: resolve(tmp, "runner.mjs"),
  loader: { ".css": "empty" },
  plugins: [{
    name: "stub-code-editor",
    setup(build) {
      build.onResolve({ filter: /\/CodeEditor$/ }, () => ({ path: "code-editor-stub", namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        loader: "js",
        contents: "export function CodeEditor() { return null; }",
      }));
    },
  }],
});
await writeFile(resolve(tmp, "runner.mjs"), built.outputFiles[0].text);
const runner = await readFile(resolve(tmp, "runner.mjs"), "utf8");

const html = `<!doctype html><html><body><div id="root"></div><pre id="status"></pre><script>
const sendLog = (kind, args) => { try { fetch("/log", { method: "POST", body: JSON.stringify({ kind, args }) }); } catch {} };
for (const kind of ["log", "warn", "error"]) { const original = console[kind]; console[kind] = (...args) => { sendLog(kind, args.map(String)); original.apply(console, args); }; }
window.addEventListener("error", (event) => sendLog("window-error", [String(event.error?.stack ?? event.message)]));
window.addEventListener("unhandledrejection", (event) => sendLog("rejection", [String(event.reason?.stack ?? event.reason)]));
</script><script type="module">
import "/runner.mjs";
const timer = setTimeout(async () => {
  await fetch("/done", { method: "POST", body: JSON.stringify({ ok: false, timeout: true }) });
}, 210000);
try {
  const result = await window.runClassicC2wTest();
  clearTimeout(timer);
  await fetch("/done", { method: "POST", body: JSON.stringify({ ok: true, result }) });
} catch (error) {
  clearTimeout(timer);
  await fetch("/done", { method: "POST", body: JSON.stringify({ ok: false, error: String(error?.stack ?? error) }) });
}
</script></body></html>`;

let finish;
const done = new Promise((resolveDone) => { finish = resolveDone; });
const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
const server = http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/log") {
    let body = ""; for await (const chunk of req) body += chunk;
    console.log("BROWSER", body); res.writeHead(204); res.end(); return;
  }
  if (url === "/done") {
    let body = ""; for await (const chunk of req) body += chunk;
    res.writeHead(204); res.end(); finish(body); return;
  }
  if (url === "/") { res.writeHead(200, { ...headers, "Content-Type": "text/html" }); res.end(html); return; }
  if (url === "/runner.mjs") { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(runner); return; }
  if (url === "/tcpip.wasm") { res.writeHead(200, { ...headers, "Content-Type": "application/wasm" }); res.end(tcpipWasm); return; }
  if (url === "/vm-worker.js") { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(assets.vmWorker); return; }
  if (url === "/ring-buffer-worker.js") { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(assets.ringWorker); return; }
  const vendor = assets.vendorFiles.get(url);
  if (vendor) { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(vendor); return; }
  if (url === "/container-environments.json") { res.writeHead(200, { ...headers, "Content-Type": "application/json" }); res.end("[]"); return; }
  if (url === "/runtime/cq-dev-shell.wasm") {
    res.writeHead(200, { ...headers, "Content-Type": "application/wasm", "Content-Length": wasmStat.size });
    createReadStream(wasm).pipe(res); return;
  }
  console.log("404", url);
  res.writeHead(404); res.end();
});
const port = 9002;
await new Promise((resolveReady) => server.listen(port, "127.0.0.1", resolveReady));
const profile = resolve(tmp, `profile-${process.pid}`);
rmSync(profile, { recursive: true, force: true });
const browserBin = process.env.C2W_BROWSER ?? "microsoft-edge";
const browser = spawn(browserBin, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-extensions",
  `--user-data-dir=${profile}`, `http://127.0.0.1:${port}/`,
], { stdio: ["ignore", "inherit", "inherit"], detached: true });
const timer = setTimeout(() => finish(JSON.stringify({ ok: false, timeout: true })), 240000);
const raw = await done;
clearTimeout(timer);
try { process.kill(-browser.pid, "SIGTERM"); } catch {}
await new Promise((resolveClose) => server.close(resolveClose));
const parsed = JSON.parse(raw);
const ok = Boolean(parsed.ok && parsed.result?.completed && parsed.result?.checksText?.includes("Inspector port"));
console.log(JSON.stringify({ ok, result: parsed }, null, 2));
process.exit(ok ? 0 : 1);
