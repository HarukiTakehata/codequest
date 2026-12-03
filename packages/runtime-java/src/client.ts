import type { RunRequest, RunResponse } from "@codequest/judge";
import { toRunResponse, type JavaRunResult, type JavaRuntime } from "./execute";

/** 资产来自 apps/web/public/java（vendored + 校验和固定，见 THIRD-PARTY-NOTICES.md）。 */
export const JAVA_ASSETS_BASE = "/java/";
const JAVA_WORKER_URL = "/java/worker-java.js?v=2";

interface InitMessage { type: "initialized"; initMs?: number }
interface InitErrorMessage { type: "init-error"; error: string }
interface ProgressMessage { type: "progress"; stage?: string; detail?: string }
interface ResultMessage extends Partial<JavaRunResult> { type: "result" }

type WorkerMessage = InitMessage | InitErrorMessage | ProgressMessage | ResultMessage;

interface ActiveRun {
  resolve: (result: JavaRunResult) => void;
  reject: (error: Error) => void;
}

function normalizeResult(message: ResultMessage): JavaRunResult {
  const stdout = String(message.stdout ?? "");
  const stderr = String(message.stderr ?? "");
  const error = String(message.error ?? "");
  return {
    ok: Boolean(message.ok),
    output: stdout || stderr || error,
    error,
    stdout,
    stderr,
    exitCode: Number(message.exitCode ?? 1),
    compileMs: message.compileMs,
    generateMs: message.generateMs,
    runMs: message.runMs,
  };
}

function teavmBaseUrl(): string {
  return new URL("teavm/", new URL(JAVA_ASSETS_BASE, location.href)).href;
}

/**
 * 直接从同源 `/java/worker-java.js` 创建经典 Worker。
 *
 * 上游 `java-wasm.iife.js` 会把 worker 源码包成 blob：blob worker 继承页面的严格 CSP，
 * TeaVM 的 `new Function` 会被 `script-src` 拦截。网络 Worker 使用自己的响应 CSP，
 * 由 `_headers` 为 `/java/worker-java.js` 单独放行 `'unsafe-eval'`，页面本身仍保持严格策略。
 */
class WorkerJavaRuntime implements JavaRuntime {
  readonly ready: Promise<void>;
  private readonly worker: Worker;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private active: ActiveRun | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private destroyed = false;

  constructor() {
    this.worker = new Worker(JAVA_WORKER_URL);
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.ready.catch(() => undefined);
    this.worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.onMessage(event.data);
    this.worker.onerror = (event) => {
      this.fail(new Error(event.message || "Java Worker 错误"));
    };
    this.worker.postMessage({ cmd: "init", baseUrl: teavmBaseUrl(), persistFiles: false });
  }

  private onMessage(message: WorkerMessage): void {
    if (message.type === "initialized") {
      this.resolveReady();
      return;
    }
    if (message.type === "init-error") {
      this.fail(new Error(message.error));
      return;
    }
    if (message.type === "progress") return;
    if (message.type === "result") {
      const current = this.active;
      this.active = null;
      current?.resolve(normalizeResult(message));
    }
  }

  private fail(error: Error): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const current = this.active;
    this.active = null;
    current?.reject(error);
    this.rejectReady(error);
    this.worker.terminate();
  }

  run(source: string, options?: { input?: string; mainClass?: string }): Promise<JavaRunResult> {
    return this.enqueue(async () => {
      await this.ready;
      if (this.destroyed) throw new Error("Java 运行时已释放");
      return new Promise<JavaRunResult>((resolve, reject) => {
        this.active = { resolve, reject };
        this.worker.postMessage({
          cmd: "run",
          source,
          input: options?.input ?? "",
          mainClass: options?.mainClass,
          platform: "posix",
        });
      });
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.worker.terminate();
    const current = this.active;
    this.active = null;
    current?.reject(new Error("Java 运行时已释放"));
    this.rejectReady(new Error("Java 运行时已释放"));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

let runtime: Promise<JavaRuntime> | null = null;

function getRuntime(): Promise<JavaRuntime> {
  if (!runtime) {
    const created = new WorkerJavaRuntime();
    runtime = created.ready.then(() => created as JavaRuntime).catch((error) => {
      created.destroy();
      runtime = null;
      throw error;
    });
  }
  return runtime;
}

/** 进入 Java 页签后预热 javac/TeaVM；失败时允许下一次运行重试。 */
export async function warmJava(): Promise<void> {
  await getRuntime();
}

/** 切换语言或离开自由模式时销毁 Java Worker 与运行时实例。 */
export function disposeJavaRuntime(): void {
  const current = runtime;
  runtime = null;
  if (current) void current.then((engine) => engine.destroy()).catch(() => undefined);
}

/** 用户代码在独立 Worker 内编译/运行，不进入主线程。 */
export async function runJava(request: RunRequest): Promise<RunResponse> {
  try {
    const engine = await getRuntime();
    const result = await Promise.race([
      engine.run(request.code, { input: request.stdin }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Java 运行超过 ${request.timeoutMs}ms`)), request.timeoutMs),
      ),
    ]);
    return toRunResponse(result);
  } catch (error) {
    // 超时或 Worker 异常后丢弃实例，下一次运行会重新创建 Worker。
    disposeJavaRuntime();
    return {
      stdout: "",
      stderr: `Java 运行时错误: ${error instanceof Error ? error.message : String(error)}`,
      exitCode: 124,
    };
  }
}
