#!/usr/bin/env node
// Browser acceptance: c2w virtual NIC + injected cq-inspector agent.
// Usage: C2W_BROWSER=/path/to/chromium node scripts/test-container-inspector.mjs [raw.wasm]
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { build } from "esbuild";
import { readFile, mkdir, stat, writeFile } from "node:fs/promises";
import { createReadStream, existsSync, openSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { loadC2wBrowserWorkerAssets } from "./c2w-browser-assets.mjs";

const root = process.cwd();
const tmp = "/tmp/opencode/c2w-inspector-test";
const wasmZst = resolve(root, "runtime/cq-dev-shell.wasm.zst");
const rawArg = process.argv[2] ?? process.env.C2W_INSPECTOR_WASM;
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
import { openContainerSession } from "./packages/runtime-shell/src/container-runtime.ts";

window.runInspectorTest = async () => {
  const logs = [];
  const log = (...args) => { logs.push(args.map(String).join(" ")); console.log(...args); };
  log("runner start");
  let finishExit;
  const exited = new Promise((resolveExit) => { finishExit = resolveExit; });
  const session = await openContainerSession({}, {
    inspector: true,
    requestId: "inspector-e2e",
    onExit: (code) => finishExit(code),
  });
  const pump = async (stream, name) => {
    const decoder = new TextDecoder();
    const reader = stream.getReader();
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; const text = decoder.decode(value, { stream: true }); log(name, JSON.stringify(text)); } } catch (error) { log(name, "error", String(error)); }
  };
  void pump(session.stdio.stdout, "stdout");
  void pump(session.stdio.stderr, "stderr");
  const inspector = await session.inspectorReady;
  if (!inspector) throw new Error("inspector client missing");
  let health = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { health = await inspector.health(); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  if (!health?.ok) throw new Error("inspector health failed");
  const exec = await inspector.exec({ cmd: "mkdir -p /workspace && printf '200 OK\\\\n' > /workspace/result.txt && printf '200 OK\\\\n'", timeoutMs: 5000 });
  const stat = await inspector.stat("/workspace/result.txt");
  const read = await inspector.readFile("/workspace/result.txt", { maxBytes: 1024 });
  const ports = await inspector.listPorts();
  await inspector.importFile({ path: "/workspace/import.txt", contentBase64: btoa("imported"), mkdirp: true, overwrite: true });
  const exported = await inspector.exportFile({ path: "/workspace/import.txt" });
  const checks = await inspector.checkGoals([
    { id: "file", check: { kind: "file-exists", path: "/workspace/result.txt" } },
    { id: "content", check: { kind: "file-contains", path: "/workspace/result.txt", value: "200 OK" } },
    { id: "port", check: { kind: "port-listening", port: 8123, protocol: "tcp" } },
    { id: "process", check: { kind: "process-match", pattern: "cq-inspector", flags: "i" } },
  ]);
  session.close();
  finishExit(0);
  await exited.catch(() => undefined);
  return { health, exec, stat, read, ports, exported, checks, logs };
};
`;

const built = await build({
  stdin: { contents: entry, resolveDir: root, loader: "ts" },
  bundle: true, format: "esm", platform: "browser", target: "es2022",
  external: ["fs", "stream"], write: false, outfile: resolve(tmp, "runner.mjs"),
});
await writeFile(resolve(tmp, "runner.mjs"), built.outputFiles[0].text);
const runner = await readFile(resolve(tmp, "runner.mjs"), "utf8");

const html = `<!doctype html><html><body><pre id="status">starting</pre><script>
const sendLog = (kind, args) => { try { fetch("/log", { method: "POST", body: JSON.stringify({ kind, args }) }); } catch {} };
for (const kind of ["log", "warn", "error"]) { const original = console[kind]; console[kind] = (...args) => { sendLog(kind, args.map(String)); original.apply(console, args); }; }
window.addEventListener("error", (event) => sendLog("window-error", [String(event.error?.stack ?? event.message)]));
window.addEventListener("unhandledrejection", (event) => sendLog("rejection", [String(event.reason?.stack ?? event.reason)]));
</script><script type="module">
import "/runner.mjs";
const status = document.getElementById("status");
const timer = setTimeout(async () => {
  status.textContent = "TIMEOUT";
  await fetch("/done", { method: "POST", body: JSON.stringify({ ok: false, timeout: true }) });
}, 180000);
try {
  const result = await window.runInspectorTest();
  clearTimeout(timer); status.textContent = "DONE";
  await fetch("/done", { method: "POST", body: JSON.stringify({ ok: true, result }) });
} catch (error) {
  clearTimeout(timer); status.textContent = "ERROR";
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
  if (url === "/container-environments.json") { res.writeHead(200, { ...headers, "Content-Type": "application/json" }); res.end("[]"); return; }
  if (url === "/tcpip.wasm") { res.writeHead(200, { ...headers, "Content-Type": "application/wasm" }); res.end(tcpipWasm); return; }
  if (url === "/vm-worker.js") { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(assets.vmWorker); return; }
  if (url === "/ring-buffer-worker.js") { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(assets.ringWorker); return; }
  const vendor = assets.vendorFiles.get(url);
  if (vendor) { res.writeHead(200, { ...headers, "Content-Type": "text/javascript" }); res.end(vendor); return; }
  if (url === "/runtime/cq-dev-shell.wasm") {
    res.writeHead(200, { ...headers, "Content-Type": "application/wasm", "Content-Length": wasmStat.size });
    createReadStream(wasm).pipe(res); return;
  }
  console.log("404", url);
  res.writeHead(404); res.end();
});
const port = 9001;
await new Promise((resolveReady) => server.listen(port, "127.0.0.1", resolveReady));
const profile = resolve(tmp, `profile-${process.pid}`);
rmSync(profile, { recursive: true, force: true });
const browserBin = process.env.C2W_BROWSER ?? "microsoft-edge";
const browser = spawn(browserBin, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-extensions",
  `--user-data-dir=${profile}`, `http://127.0.0.1:${port}/`,
], { stdio: ["ignore", "inherit", "inherit"], detached: true });
const timer = setTimeout(() => finish(JSON.stringify({ ok: false, timeout: true })), 210000);
const raw = await done;
clearTimeout(timer);
try { process.kill(-browser.pid, "SIGTERM"); } catch {}
await new Promise((resolveClose) => server.close(resolveClose));
const parsed = JSON.parse(raw);
const checks = parsed.result?.checks ?? {};
const ok = Boolean(parsed.ok
  && parsed.result?.health?.ok
  && parsed.result?.exec?.stdout?.includes("200 OK")
  && parsed.result?.stat?.exists
  && parsed.result?.read?.contentBase64
  && parsed.result?.exported?.contentBase64 === btoa("imported")
  && checks.file === true
  && checks.content === true
  && checks.port === true
  && checks.process === true);
console.log(JSON.stringify({ ok, result: parsed }, null, 2));
process.exit(ok ? 0 : 1);
