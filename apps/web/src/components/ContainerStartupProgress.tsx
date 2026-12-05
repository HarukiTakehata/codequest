import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";

export interface ContainerStartupProgressState {
  phase: "downloading" | "starting" | "error";
  loaded?: number;
  total?: number;
  message?: string;
  environment?: string;
  requestId?: string;
}

export function startupPercent(loaded = 0, total = 0): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
}

export function formatRuntimeBytes(bytes = 0): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MiB";
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** 一次下载进度采样，用于估算速率与剩余时间。 */
export interface ProgressSample {
  /** 采样时刻（毫秒，单调时钟）。 */
  at: number;
  /** 该时刻的累计已传输字节。 */
  loaded: number;
}

/** 估算速率（字节/秒）；样本跨度太短或没有增量时返回 0，避免抖动出荒谬数字。 */
export function estimateSpeed(samples: readonly ProgressSample[]): number {
  if (samples.length < 2) return 0;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const elapsedMs = last.at - first.at;
  const gained = last.loaded - first.loaded;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 400 || gained <= 0) return 0;
  return (gained / elapsedMs) * 1000;
}

/** 估算剩余时间（毫秒）；无法估算时返回 null，避免显示假数字。 */
export function estimateRemainingMs(samples: readonly ProgressSample[], total = 0): number | null {
  const speed = estimateSpeed(samples);
  if (!Number.isFinite(total) || total <= 0 || speed <= 0 || !samples.length) return null;
  const remaining = total - samples[samples.length - 1].loaded;
  if (remaining <= 0) return 0;
  return Math.round((remaining / speed) * 1000);
}

/** 传输速率文本；弱网下 KiB/s 比 MiB/s 更能说明「还在动」。 */
export function formatSpeed(bytesPerSecond = 0): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "0 KiB/s";
  const mib = bytesPerSecond / 1024 / 1024;
  if (mib >= 1) return `${mib.toFixed(1)} MiB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KiB/s`;
}

const STALL_AFTER_MS = 12_000;
const SAMPLE_WINDOW_MS = 8_000;
/** 超过这个体积才提示「可以先切到别的语言」，小文件提示反而是噪音。 */
const SWITCH_HINT_BYTES = 8 * 1024 * 1024;

export function ContainerStartupProgress({ progress, kind = "container" }: {
  progress: ContainerStartupProgressState;
  kind?: "container" | "runtime";
}) {
  const { t } = useI18n();
  const runtime = kind === "runtime";
  const downloading = progress.phase === "downloading";
  const error = progress.phase === "error";
  const percent = startupPercent(progress.loaded, progress.total);
  const total = progress.total ?? 0;

  const loadedRef = useRef(progress.loaded ?? 0);
  loadedRef.current = progress.loaded ?? 0;
  const totalRef = useRef(total);
  totalRef.current = total;

  const [rate, setRate] = useState<{ speed: number; remainingMs: number | null; stalled: boolean } | null>(null);
  const [waitedSec, setWaitedSec] = useState(0);

  // 下载中每秒采样：给出速率、剩余时间与「停滞」判断。
  // 这些数字只在客户端出现（SSR/首帧直接跳过），不影响静态标记。
  useEffect(() => {
    if (!downloading) {
      setRate(null);
      return;
    }
    const samples: ProgressSample[] = [];
    let lastLoaded = -1;
    let lastChangeAt = performance.now();
    const tick = () => {
      const now = performance.now();
      const loaded = loadedRef.current;
      if (loaded !== lastLoaded) {
        lastLoaded = loaded;
        lastChangeAt = now;
      }
      samples.push({ at: now, loaded });
      while (samples.length > 2 && now - samples[0].at > SAMPLE_WINDOW_MS) samples.shift();
      const totalNow = totalRef.current;
      setRate({
        speed: estimateSpeed(samples),
        remainingMs: estimateRemainingMs(samples, totalNow),
        stalled: totalNow > 0 && loaded < totalNow && now - lastChangeAt > STALL_AFTER_MS,
      });
    };
    tick();
    const id = setInterval(tick, 1_000);
    return () => clearInterval(id);
  }, [downloading]);

  // 启动/解压阶段没有字节进度，用走秒证明进程还活着，而不是静止不动。
  useEffect(() => {
    if (downloading || error) {
      setWaitedSec(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(() => setWaitedSec(Math.floor((Date.now() - started) / 1000)), 1_000);
    return () => clearInterval(id);
  }, [downloading, error]);

  const title = t(error
    ? runtime ? "progress.runtimeError" : "progress.error"
    : downloading
      ? "progress.loading"
      : runtime ? "progress.runtimeStarting" : "progress.starting");
  const detail = error
    ? progress.message || t(runtime ? "progress.runtimeRetry" : "progress.retry")
    : downloading
      ? progress.total
        ? `${formatRuntimeBytes(progress.loaded)} / ${formatRuntimeBytes(progress.total)}`
        : t("progress.transferred", { loaded: formatRuntimeBytes(progress.loaded) })
      : t(runtime ? "progress.runtimeInitializing" : "progress.initializing");

  const durationText = (ms: number): string => {
    const seconds = Math.max(1, Math.round(ms / 1000));
    if (seconds < 60) return t("progress.seconds", { seconds });
    return t("progress.minutes", { minutes: Math.max(1, Math.round(seconds / 60)) });
  };

  return (
    <div className={`container-startup-progress is-${progress.phase}`} role="status" aria-live="polite">
      <div className="container-startup-heading">
        <span>{title}</span>
        {downloading && <strong>{percent}%</strong>}
      </div>
      <div
        className="container-startup-track"
        role="progressbar"
        aria-label={title}
        {...(downloading
          ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": percent }
          : { "aria-valuetext": error ? t("progress.failed") : t(runtime ? "progress.runtimeStartingShort" : "progress.startingShort") })}
      >
        <div
          className={`container-startup-bar ${downloading ? "is-determinate" : "is-indeterminate"}`}
          style={downloading ? { width: `${percent}%` } : undefined}
        />
      </div>
      <p>{detail}</p>
      {downloading && rate?.remainingMs != null && rate.speed > 0 && (
        <p className="container-startup-hint">
          {t("progress.etaDetail", { time: durationText(rate.remainingMs), speed: formatSpeed(rate.speed) })}
        </p>
      )}
      {downloading && rate?.stalled && (
        <p className="container-startup-hint is-warn">{t("progress.stalled")}</p>
      )}
      {downloading && total >= SWITCH_HINT_BYTES && (
        <p className="container-startup-hint">{t("progress.switchHint")}</p>
      )}
      {!downloading && !error && waitedSec >= 3 && (
        <p className="container-startup-hint">{t("progress.waited", { seconds: waitedSec })}</p>
      )}
    </div>
  );
}
