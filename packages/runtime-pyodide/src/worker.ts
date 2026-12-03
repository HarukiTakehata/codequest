/// <reference lib="webworker" />
import type { RunRequest, RunResponse } from "@codequest/judge";
import { installRuntimeAssetFetch } from "../../runtime-shell/src/runtime-fetch-cache";
import { executePython, PYODIDE_BASE, type PyodideLike } from "./execute";

installRuntimeAssetFetch(["/pyodide/"]);

interface PyodideModule {
  loadPyodide(config: { indexURL: string }): Promise<PyodideLike>;
}

type IncomingMessage =
  | { type: "preload" }
  | { type: "run"; request: RunRequest };

type OutgoingMessage =
  | { type: "ready" }
  | { type: "result"; response: RunResponse }
  | { type: "error"; message: string };

let instance: Promise<PyodideLike> | null = null;

function pyodide(): Promise<PyodideLike> {
  if (!instance) {
    instance = (async () => {
      // 本 Worker 是 ES module：不能用 classic worker 的 importScripts；
      // Pyodide 工件已 vendored 到本地 /pyodide/，ESM 入口与 indexURL 都指向本地文件。
      const indexURL = new URL(PYODIDE_BASE, self.location.href).href;
      const module = await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`) as PyodideModule;
      return module.loadPyodide({ indexURL });
    })().catch((error) => {
      instance = null;
      throw error;
    });
  }
  return instance;
}

function post(message: OutgoingMessage): void {
  self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<IncomingMessage>) => {
  const message = event.data;
  try {
    if (message.type === "preload") {
      await pyodide();
      post({ type: "ready" });
      return;
    }
    if (message.type === "run") {
      const response = await executePython(await pyodide(), message.request);
      post({ type: "result", response });
    }
  } catch (error) {
    post({
      type: "error",
      message: `Pyodide 加载失败: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
};
