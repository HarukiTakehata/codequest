import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadingTipText, pickLoadingTip, type TipLocale } from "./loading-tips";

/** tip 与进度条淡入时长；遮罩从首帧起即不透明，避免目的页面先闪现一帧。 */
export const TIP_IN_MS = 460;
/** 单条词条最短显示时间，从文本挂载时计起。 */
export const TIP_MIN_VISIBLE_MS = 1000;
/** 未就绪时的原地换词间隔；轮换本身不带动画。 */
export const TIP_ROTATE_MS = 5000;
/** 就绪后进度条走完最后一段的时长。 */
export const BAR_COMPLETE_MS = 220;
/** 退场时 tip 与进度条淡出时长。 */
export const TIP_OUT_MS = 240;
/** 遮罩淡出时长。 */
export const VEIL_OUT_MS = 360;
/** 目的内容淡入时长。 */
export const CONTENT_IN_MS = 440;
/** 长时间未就绪时的安全释放上限。 */
export const HARD_TIMEOUT_MS = 30_000;
/** 模拟进度从 0 走到 92% 的时长。 */
export const PROGRESS_RAMP_MS = 2400;
/** 遮罩、tip、进度条全部完成入场的时间。 */
export const ENTER_SETTLE_MS = TIP_IN_MS;

export type EntryPhase = "idle" | "entering" | "holding" | "completing" | "leaving" | "revealing" | "done";

export interface EntryState {
  surface: string;
  phase: EntryPhase;
  startedAt: number;
  readyAt: number | null;
  completingAt: number | null;
  leavingAt: number | null;
  revealingAt: number | null;
  tipMountedAt: number;
  rotations: number;
  now: number;
}

export function startEntry(surface: string, at: number, ready = false): EntryState {
  return {
    surface,
    phase: "entering",
    startedAt: at,
    readyAt: ready ? at : null,
    completingAt: null,
    leavingAt: null,
    revealingAt: null,
    tipMountedAt: at,
    rotations: 0,
    now: at,
  };
}

export function markEntryReady(state: EntryState, at: number): EntryState {
  if (state.phase === "idle" || state.phase === "done" || state.readyAt != null) return state;
  return { ...state, readyAt: at };
}

/**
 * 纯状态机：根据当前时间推进相位、轮换词条与超时。
 * 边界时间按理论值计算，不因 tick 抖动累积漂移。
 */
export function advanceEntry(state: EntryState, at: number): EntryState {
  if (state.phase === "idle" || state.phase === "done") {
    return state.now === at ? state : { ...state, now: at };
  }
  let next: EntryState = { ...state, now: at };
  for (let guard = 0; guard < 8; guard += 1) {
    if (next.phase === "entering") {
      if (at < next.startedAt + ENTER_SETTLE_MS) break;
      next = { ...next, phase: "holding" };
      continue;
    }
    if (next.phase === "holding") {
      if (next.readyAt == null && at >= next.startedAt + HARD_TIMEOUT_MS) {
        next = { ...next, readyAt: next.startedAt + HARD_TIMEOUT_MS };
      }
      if (next.readyAt != null) {
        const gate = Math.max(next.readyAt, next.tipMountedAt + TIP_MIN_VISIBLE_MS);
        if (at < gate) break;
        next = { ...next, phase: "completing", completingAt: gate };
        continue;
      }
      if (at < next.tipMountedAt + TIP_ROTATE_MS) break;
      next = { ...next, rotations: next.rotations + 1, tipMountedAt: at };
      break;
    }
    if (next.phase === "completing") {
      const boundary = (next.completingAt ?? at) + BAR_COMPLETE_MS;
      if (at < boundary) break;
      next = { ...next, phase: "leaving", leavingAt: boundary };
      continue;
    }
    if (next.phase === "leaving") {
      const boundary = (next.leavingAt ?? at) + TIP_OUT_MS;
      if (at < boundary) break;
      next = { ...next, phase: "revealing", revealingAt: boundary };
      continue;
    }
    if (next.phase === "revealing") {
      const boundary = (next.revealingAt ?? at) + CONTENT_IN_MS;
      if (at < boundary) break;
      next = { ...next, phase: "done" };
      break;
    }
    break;
  }
  return next;
}

/** 视觉进度：模拟到 92%，就绪后补到 100%；真实进度只增不减。 */
export function entryPercent(state: EntryState, liveProgress?: number | null): number {
  const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
  if (state.phase === "done" || state.phase === "revealing" || state.phase === "leaving") return 100;
  if (state.phase === "completing") {
    const start = state.completingAt ?? state.now;
    return 92 + 8 * clamp01((state.now - start) / BAR_COMPLETE_MS);
  }
  const ramp = clamp01((state.now - state.startedAt) / PROGRESS_RAMP_MS);
  const simulated = 92 * (1 - (1 - ramp) ** 3);
  const real = typeof liveProgress === "number" && Number.isFinite(liveProgress)
    ? Math.min(clamp01(liveProgress), 0.98) * 100
    : 0;
  return Math.max(simulated, real);
}

function monotonicNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

const TIP_STORAGE_PREFIX = "cq:loading-tip:";
const memoryLastTip = new Map<string, string>();

function readLastTip(surface: string): string | null {
  try {
    return sessionStorage.getItem(TIP_STORAGE_PREFIX + surface) ?? memoryLastTip.get(surface) ?? null;
  } catch {
    return memoryLastTip.get(surface) ?? null;
  }
}

function writeLastTip(surface: string, tipId: string): void {
  memoryLastTip.set(surface, tipId);
  try {
    sessionStorage.setItem(TIP_STORAGE_PREFIX + surface, tipId);
  } catch {
    // 无存储权限时只保留内存去重。
  }
}

export interface UseEntryTransitionOptions {
  /** 当前是否处于需要过渡的目标路由。 */
  active: boolean;
  /** 目的页面数据是否已经 settle（成功或失败）。 */
  ready: boolean;
  /** 过渡标识，如 free、course:<id>。 */
  surface: string;
  locale: TipLocale;
  /** 可选真实进度（0–1），仅用于显示，不改变就绪判定。 */
  progress?: number | null;
}

export interface EntryTransitionView {
  phase: EntryPhase;
  overlay: boolean;
  percent: number;
  tipId: string | null;
  tipText: string;
}

export function useEntryTransition(options: UseEntryTransitionOptions): EntryTransitionView {
  const { active, ready, surface, locale, progress } = options;
  const [state, setState] = useState<EntryState | null>(null);
  const [tipId, setTipId] = useState<string | null>(null);
  const readyRef = useRef(ready);
  const localeRef = useRef(locale);
  const tipIdRef = useRef<string | null>(null);
  const rotationRef = useRef(0);
  readyRef.current = ready;
  localeRef.current = locale;

  useLayoutEffect(() => {
    if (!active || !surface) {
      setState(null);
      setTipId(null);
      tipIdRef.current = null;
      rotationRef.current = 0;
      return;
    }
    const at = monotonicNow();
    const picked = pickLoadingTip({ locale: localeRef.current, avoidTipId: readLastTip(surface) });
    tipIdRef.current = picked.id;
    rotationRef.current = 0;
    writeLastTip(surface, picked.id);
    setTipId(picked.id);
    setState(startEntry(surface, at, readyRef.current));
  }, [active, surface]);

  useEffect(() => {
    if (!active || !ready) return;
    setState((previous) => previous && previous.phase !== "done"
      ? markEntryReady(previous, monotonicNow())
      : previous);
  }, [active, ready]);

  const running = state != null && state.phase !== "done";
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    const tick = () => {
      setState((previous) => previous ? advanceEntry(previous, monotonicNow()) : previous);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);

  const rotations = state?.rotations ?? 0;
  useEffect(() => {
    if (!state || rotations === rotationRef.current) return;
    rotationRef.current = rotations;
    const picked = pickLoadingTip({ locale: localeRef.current, avoidTipId: tipIdRef.current });
    tipIdRef.current = picked.id;
    writeLastTip(state.surface, picked.id);
    setTipId(picked.id);
  }, [rotations]);

  const current = state && state.surface === surface ? state : null;
  const phase = current?.phase ?? "idle";
  return {
    phase,
    overlay: current != null && phase !== "done",
    percent: current ? entryPercent(current, progress) : 0,
    tipId: current ? tipId : null,
    tipText: current && tipId ? loadingTipText(tipId, locale) : "",
  };
}
