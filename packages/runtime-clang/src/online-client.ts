import type { RunRequest, RunResponse } from "@codequest/judge";

export const CLANG_ASSETS_BASE = "/clang/";

type WorkerMessage =
  | { type: "ready" }
  | { type: "result"; response: RunResponse }
  | { type: "error"; message: string };

interface ActiveRun {
  timer: ReturnType<typeof setTimeout>;
  succeed: (response: RunResponse) => void;
  fail: (error: Error) => void;
}

const WARM_TIMEOUT_MS = 120_000;
let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let resolveReady: (() => void) | null = null;
let rejectReady: ((error: Error) => void) | null = null;
let active: ActiveRun | null = null;
let queue: Promise<unknown> = Promise.resolve();

function errorResponse(message: string, exitCode = 1): RunResponse {
  return { stdout: "", stderr: message, exitCode, logs: [] };
}

function failActive(error: Error): void {
  const current = active;
  active = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.fail(error);
}

function failReady(error: Error): void {
  const reject = rejectReady;
  rejectReady = null;
  resolveReady = null;
  ready = null;
  reject?.(error);
}

function terminateWorker(error?: Error): void {
  worker?.terminate();
  worker = null;
  if (error) {
    failActive(error);
    failReady(error);
    return;
  }
  ready = null;
  resolveReady = null;
  rejectReady = null;
}

function workerBaseUrl(): string {
  return new URL(CLANG_ASSETS_BASE, globalThis.location?.href ?? "http://localhost/").href;
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const next = new Worker(new URL("./online-worker.ts", import.meta.url), { type: "module" });
  worker = next;
  ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => undefined);
  next.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data;
    if (message.type === "ready") {
      resolveReady?.();
      resolveReady = null;
      rejectReady = null;
      return;
    }
    if (message.type === "result") {
      const current = active;
      active = null;
      if (!current) return;
      clearTimeout(current.timer);
      current.succeed(message.response);
      return;
    }
    terminateWorker(new Error(message.message));
  };
  next.onerror = (event) => {
    terminateWorker(new Error(event.message || "C/C++ Worker 错误"));
  };
  next.postMessage({ type: "preload", baseUrl: workerBaseUrl() });
  return next;
}

export function warmCpp(): Promise<void> {
  ensureWorker();
  const current = ready;
  if (!current) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      terminateWorker();
      reject(new Error(`C/C++ 运行时加载超过 ${WARM_TIMEOUT_MS}ms`));
    }, WARM_TIMEOUT_MS);
    current.then(
      () => { clearTimeout(timer); resolve(); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function runOnce(request: RunRequest): Promise<RunResponse> {
  return new Promise<RunResponse>((resolve) => {
    const currentWorker = worker;
    if (!currentWorker) {
      resolve(errorResponse("C/C++ Worker 未就绪"));
      return;
    }
    const timer = setTimeout(() => {
      const current = active;
      active = null;
      terminateWorker();
      current?.succeed({
        stdout: "",
        stderr: `C/C++ 编译运行超过 ${request.timeoutMs}ms，已终止`,
        exitCode: 124,
        logs: [],
      });
    }, request.timeoutMs + 1000);
    active = {
      timer,
      succeed: (response) => { clearTimeout(timer); resolve(response); },
      fail: (error) => { clearTimeout(timer); resolve(errorResponse(error.message)); },
    };
    try {
      currentWorker.postMessage({ type: "run", baseUrl: workerBaseUrl(), request });
    } catch (error) {
      failActive(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

/** 用户 C++ 代码在独立 Worker 内由 wasm-clang 编译并运行（AGENTS.md #4）。 */
export function runCppOnline(request: RunRequest): Promise<RunResponse> {
  return enqueue(async () => {
    try {
      await warmCpp();
    } catch (error) {
      return errorResponse(`C/C++ 运行时加载失败: ${error instanceof Error ? error.message : String(error)}`);
    }
    return runOnce(request);
  });
}

export function disposeCpp(): void {
  terminateWorker(new Error("C/C++ Worker 已释放"));
}
