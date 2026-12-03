import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding?: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("Java 运行时 CSP", () => {
  it("Java Worker 从同源网络 URL 加载，不再包成继承页面 CSP 的 blob", () => {
    const client = read("packages/runtime-java/src/client.ts");
    expect(client).toContain('const JAVA_WORKER_URL = "/java/worker-java.js?v=2"');
    expect(client).toContain("new Worker(JAVA_WORKER_URL)");
    expect(client).not.toContain("window.JavaWasm");
    expect(client).not.toContain("createRuntime(");
    expect(client).not.toContain("URL.createObjectURL");
  });

  it("只对 /java/worker-java.js 放行 unsafe-eval，页面 CSP 保持严格", () => {
    const headers = read("apps/web/public/_headers");
    const global = headers.slice(0, headers.indexOf("/admin/assets/*"));
    const javaWorker = headers.slice(headers.indexOf("/java/worker-java.js"));
    expect(global).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(global).not.toContain("'unsafe-eval'");
    expect(javaWorker).toContain("! Content-Security-Policy");
    expect(javaWorker).toContain("script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'");
  });
});
