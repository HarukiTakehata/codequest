import type { Lang } from "@codequest/judge";
import { preloadRuntimeAssets, type PreloadLang } from "./runtime-preload";
import { disposeRuntime, warmRuntime } from "./runners";

export type RuntimePreparationPhase = "downloading" | "starting" | "ready" | "error";

export interface RuntimePreparationState {
  phase: RuntimePreparationPhase;
  loaded?: number;
  total?: number;
  message?: string;
}

type Listener = (state: RuntimePreparationState) => void;

interface RuntimeTask {
  state: RuntimePreparationState;
  listeners: Set<Listener>;
  running: boolean;
  warmed: boolean;
  cancelled: boolean;
  /** 取消时中止进行中的下载，避免切走后旧语言继续占用带宽。 */
  controller: AbortController;
}

const PRELOADABLE = new Set<Lang>(["python", "cpp", "java"]);
const tasks = new Map<PreloadLang, RuntimeTask>();

function notify(task: RuntimeTask): void {
  for (const listener of [...task.listeners]) listener(task.state);
}

function startTask(lang: PreloadLang, task: RuntimeTask): void {
  if (task.running || task.cancelled) return;
  task.running = true;
  void (async () => {
    try {
      if (task.state.phase === "downloading") {
        await preloadRuntimeAssets(lang, (progress) => {
          task.state = { phase: "downloading", loaded: progress.loaded, total: progress.total };
          notify(task);
        }, { signal: task.controller.signal });
      }
      if (task.cancelled || task.listeners.size === 0) {
        task.state = { phase: "ready" };
        return;
      }
      task.state = { phase: "starting" };
      notify(task);
      await warmRuntime(lang);
      if (task.cancelled) {
        disposeRuntime(lang);
        return;
      }
      task.warmed = true;
      task.state = { phase: "ready" };
      notify(task);
    } catch (error) {
      // 主动取消（切换语言）不算失败，不弹错误态。
      if (task.cancelled || task.controller.signal.aborted) return;
      task.state = {
        phase: "error",
        message: error instanceof Error ? error.message : String(error),
      };
      notify(task);
    } finally {
      task.running = false;
    }
  })();
}

/**
 * 进入语言页签即开始准备运行时：先把大文件写入与 Service Worker 共用的 Cache Storage，
 * 再在后台创建可复用的 Worker / 运行时实例。返回取消订阅函数。
 */
export function prepareRuntime(lang: Lang, listener: Listener): () => void {
  if (!PRELOADABLE.has(lang)) {
    listener({ phase: "ready" });
    return () => undefined;
  }
  const key = lang as PreloadLang;
  let task = tasks.get(key);
  if (!task || task.state.phase === "error") {
    task = {
      state: { phase: "downloading", loaded: 0, total: 0 },
      listeners: new Set(),
      running: false,
      warmed: false,
      cancelled: false,
      controller: new AbortController(),
    };
    tasks.set(key, task);
    startTask(key, task);
  }
  task.listeners.add(listener);
  listener(task.state);
  if (task.state.phase === "ready" && !task.warmed) startTask(key, task);
  return () => { task!.listeners.delete(listener); };
}

/** 离开语言页签时丢弃任务状态；已预热的 Worker 由调用方通过 disposeRuntime 释放。 */
export function resetRuntimePreparation(lang: Lang): void {
  if (!PRELOADABLE.has(lang)) return;
  const key = lang as PreloadLang;
  const task = tasks.get(key);
  if (!task) return;
  tasks.delete(key);
  task.cancelled = true;
  // 中止仍在进行的下载：否则旧语言会继续占用带宽，新语言看起来像卡死。
  task.controller.abort();
  task.listeners.clear();
  if (task.warmed) disposeRuntime(lang);
}
