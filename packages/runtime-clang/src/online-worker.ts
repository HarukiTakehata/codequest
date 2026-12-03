import type { RunRequest, RunResponse } from "@codequest/judge";
import { createCompiler } from "@live-codes/clang-wasm";
import { installRuntimeAssetFetch } from "../../runtime-shell/src/runtime-fetch-cache";
import { toRunResponse } from "./online";

installRuntimeAssetFetch(["/clang/"]);

type IncomingMessage =
  | { type: "preload"; baseUrl: string }
  | { type: "run"; baseUrl: string; request: RunRequest };

type OutgoingMessage =
  | { type: "ready" }
  | { type: "result"; response: RunResponse }
  | { type: "error"; message: string };

let compiler: Awaited<ReturnType<typeof createCompiler>> | null = null;

function post(message: OutgoingMessage): void {
  self.postMessage(message);
}

async function compilerFor(baseUrl: string): Promise<Awaited<ReturnType<typeof createCompiler>>> {
  if (!compiler) {
    compiler = await createCompiler("cpp", { baseUrl }).catch((error) => {
      compiler = null;
      throw error;
    });
  }
  return compiler;
}

self.onmessage = async (event: MessageEvent<IncomingMessage>) => {
  const message = event.data;
  try {
    if (message.type === "preload") {
      await compilerFor(message.baseUrl);
      post({ type: "ready" });
      return;
    }
    if (message.type === "run") {
      const activeCompiler = await compilerFor(message.baseUrl);
      const result = await activeCompiler.run(message.request.code, message.request.stdin);
      post({
        type: "result",
        response: toRunResponse({
          stdout: result.stdout, stderr: result.stderr, errors: result.errors,
          exitCode: result.exitCode, compileMs: result.compileMs, runMs: result.runMs,
        }),
      });
    }
  } catch (error) {
    post({
      type: "error",
      message: `C/C++ 运行时加载失败: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
};
