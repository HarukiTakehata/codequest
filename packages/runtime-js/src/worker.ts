import type { RunRequest } from "@codequest/judge";
import { executeJs } from "./exec";

// 保留在产物中的修订号：Worker 文件名哈希随之变化，绕过旧版 strict-CSP immutable 缓存。
self.name = "codequest-js-runtime-csp-2026-11-29";

self.onmessage = async (event: MessageEvent<RunRequest>) => {
  try {
    const response = await executeJs(event.data);
    self.postMessage(response);
  } catch (error) {
    self.postMessage({
      stdout: "",
      stderr: `Worker 执行失败: ${error instanceof Error ? error.message : String(error)}`,
      exitCode: 1,
    });
  }
};
