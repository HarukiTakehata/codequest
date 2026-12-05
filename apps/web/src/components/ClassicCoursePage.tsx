import { useCallback, useEffect, useRef, useState } from "react";
import type { ClassicDialogueControls } from "@codequest/classic-dialogue-ui";
import { ArrowLeft, ListTree, Play, Send } from "lucide-react";
import { MarkdownContent } from "@codequest/markdown-ui";
import { compareOutput, evaluateGoals, type DiffMode, type GoalStatus, type RunResponse } from "@codequest/judge";
import { classicChallengeLanguages, CLASSIC_LANG_LABELS, initialClassicCode } from "../../../../src/lib/classic/languages";
import type { ClassicLang } from "../../../../src/lib/classic/format";
import { ApiError, classic, type ClassicAttemptVerdict, type ClassicCaseVerdict, type ClassicDialogue, type ClassicLevelDetail, type ClassicOutline, type ClassicTestCaseView, type CourseInfo } from "../api";
import { buildClassicAttemptBody, isRevisionConflict, nextAttemptAfterVerdict, shouldClearAttempt } from "../classic-helpers";
import { runCode, disposeRuntime } from "../runners";
import { prepareRuntime, resetRuntimePreparation, type RuntimePreparationState } from "../runtime-session";
import { useI18n } from "../i18n/I18nProvider";
import { LazyCodeEditor } from "./LazyCodeEditor";
import { BootStatus } from "./BootStatus";
import { ContainerStartupProgress, type ContainerStartupProgressState } from "./ContainerStartupProgress";
import { GoalPanel } from "./GoalPanel";
import { JudgePanel } from "./JudgePanel";
import { ClassicDialoguePlayer, type DialogueTraceEntry } from "./ClassicDialoguePlayer";
import { ClassicCourseContents } from "./ClassicCourseContents";
import { ClassicTestCaseCards } from "./ClassicTestCaseCards";
import { ClassicTerminal } from "./ClassicTerminal";
import { openAutomatedContainerSession, type ContainerSession } from "@codequest/runtime-shell/src/container-runtime";
import "driver.js/dist/driver.css";
import { createTour, getClassicTourSteps } from "../tour";

type JudgeResult = { passed: boolean; score: number; total: number; results: ClassicCaseVerdict[] };

/** 等待 c2w 工件下载完成；下载阶段按进度消息重置停滞计时。 */
function waitForContainerStart(requestId: string, timeoutMessage: string): Promise<void> {
  if (typeof BroadcastChannel === "undefined") return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const channel = new BroadcastChannel("codequest-c2w-progress");
    let timer: ReturnType<typeof setTimeout>;
    const close = () => { clearTimeout(timer); channel.close(); };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { close(); reject(new Error(timeoutMessage)); }, 120_000);
    };
    channel.onmessage = (event: MessageEvent<ContainerStartupProgressState>) => {
      const next = event.data;
      if (!next || (next.requestId && next.requestId !== requestId)) return;
      if (next.phase === "downloading") arm();
      else if (next.phase === "starting") { close(); resolve(); }
      else if (next.phase === "error") { close(); reject(new Error(next.message || timeoutMessage)); }
    };
    arm();
  });
}

export interface ClassicPreviewSession {
  /** Increments whenever the editor posts a new draft snapshot. */
  version: number;
  outline: ClassicOutline;
  levels: Record<string, ClassicLevelDetail>;
  mediaUrls?: {
    images: Record<string, string[]>;
    audio: Record<string, string[]>;
  };
  /** Event-flow preview overrides the level intro until the next level selection. */
  dialogueOverride?: { dialogue: ClassicDialogue; run: number } | null;
}

const LANG_LABEL: Record<string, string> = CLASSIC_LANG_LABELS;
const NARROW_SCREEN_QUERY = "(max-width: 900px)";
const MOBILE_EDITOR_QUERY = "(pointer: coarse)";

function mergePreviewOutline(previous: ClassicOutline | null, next: ClassicOutline): ClassicOutline {
  if (!previous) return next;
  const previousById = new Map(previous.levels.map((level) => [level.id, level]));
  const levels = next.levels.map((level) => {
    const old = previousById.get(level.id);
    return old ? {
      ...level,
      status: old.status,
      attemptCount: old.attemptCount,
      bestScore: old.bestScore,
      passedAt: old.passedAt,
      completionId: old.completionId,
    } : level;
  });
  const completedLevels = levels.filter((level) => level.status === "completed");
  return {
    ...next,
    levels,
    progress: {
      ...next.progress,
      revision: previous.progress.revision,
      currentLevelId: previous.progress.currentLevelId ?? next.progress.currentLevelId,
      completed: completedLevels.length,
      points: completedLevels.reduce((sum, level) => sum + level.rewardPoints, 0),
      variables: previous.progress.variables,
    },
  };
}

function isNarrowScreen() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(NARROW_SCREEN_QUERY).matches);
}

function isMobileEditor() {
  // 窄屏布局不等于移动设备：编辑器预览 iframe 在桌面上也常是窄的。
  // 只读降级只应针对触屏/粗指针的移动输入，否则桌面预览会误报“请在桌面端编辑”。
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(MOBILE_EDITOR_QUERY).matches);
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

type AttemptRun = { caseId: string; stdout: string; stderr: string; exitCode: number };

function normalizedDiffMode(mode?: string): DiffMode {
  return mode && ["exact", "eol", "ws", "regex-line", "numeric-tol"].includes(mode) ? mode as DiffMode : "eol";
}

function shellJoin(argv: string[]): string {
  return argv.map((arg) => /^[A-Za-z0-9_./:=+-]+$/.test(arg)
    ? arg
    : `'${arg.replace(/'/g, `'"'"'`)}'`).join(" ");
}

function runtimeCheckName(id: string, checks: Array<{ id: string; name?: string }>): string {
  return checks.find((check) => check.id === id)?.name ?? id;
}

function verdictForCase(testCase: ClassicTestCaseView, run: AttemptRun): ClassicCaseVerdict {
  const mode = normalizedDiffMode(testCase.mode);
  const expected = testCase.expected;
  if (expected === undefined) {
    return { caseId: testCase.id, visibility: testCase.visibility, passed: false, reason: "missing" };
  }
  const diff = compareOutput(expected, run.stdout, mode);
  const passed = !run.stderr && diff.length === 0;
  const reason = run.stderr ? "stderr" as const : passed ? "ok" as const : "output" as const;
  if (testCase.visibility !== "public") {
    return { caseId: testCase.id, visibility: testCase.visibility, passed, reason };
  }
  return {
    caseId: testCase.id, visibility: "public", passed, reason,
    actual: run.stdout, stderr: run.stderr, exitCode: run.exitCode, expected, diff,
  };
}

function attemptKey(courseId: string, levelId: string) { return `codequest:classic:attempt:${courseId}:${levelId}`; }
function loadAttemptId(courseId: string, levelId: string) {
  try { return sessionStorage.getItem(attemptKey(courseId, levelId)) || crypto.randomUUID(); } catch { return crypto.randomUUID(); }
}
function saveAttemptId(courseId: string, levelId: string, id: string) { try { sessionStorage.setItem(attemptKey(courseId, levelId), id); } catch {} }
function clearAttemptId(courseId: string, levelId: string) { try { sessionStorage.removeItem(attemptKey(courseId, levelId)); } catch {} }

export function ClassicCoursePage({ course, levelId, onBack, onLevelChange, preview, onContentReady }: {
  course: CourseInfo;
  levelId?: string;
  onBack: () => void;
  onLevelChange: (levelId?: string) => void;
  preview?: ClassicPreviewSession;
  /** 首次目录加载 settle（成功或失败）后通知进入过渡层。 */
  onContentReady?: () => void;
}) {
  const { t } = useI18n();
  const onContentReadyRef = useRef(onContentReady);
  onContentReadyRef.current = onContentReady;
  const isPreview = Boolean(preview);
  const [outline, setOutline] = useState<ClassicOutline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClassicLevelDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailSettled, setDetailSettled] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [editorMounted, setEditorMounted] = useState(false);
  const [code, setCode] = useState("");
  const [activeLang, setActiveLang] = useState("");
  const codeByLangRef = useRef<Record<string, string>>({});
  const [introDone, setIntroDone] = useState(false);
  const [introTrace, setIntroTrace] = useState<DialogueTraceEntry[]>([]);
  const [output, setOutput] = useState("");
  const [lastRun, setLastRun] = useState<RunResponse | null>(null);
  const [goals, setGoals] = useState<GoalStatus[]>([]);
  const [judge, setJudge] = useState<JudgeResult | null>(null);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runtimeState, setRuntimeState] = useState<RuntimePreparationState | null>(null);
  const [runtimeReady, setRuntimeReady] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [c2wSession, setC2wSession] = useState<ContainerSession | null>(null);
  const [c2wInspectorReady, setC2wInspectorReady] = useState(false);
  const [c2wInspectorError, setC2wInspectorError] = useState<string | null>(null);
  const [runtimeCheckResults, setRuntimeCheckResults] = useState<Array<{ id: string; name: string; passed: boolean }>>([]);
  const [dialogueControls, setDialogueControls] = useState<ClassicDialogueControls | null>(null);
  const [attemptId, setAttemptId] = useState("");
  const [pendingCompletion, setPendingCompletion] = useState<{ completionId: string; outroDialogueId?: string } | null>(null);
  const [completing, setCompleting] = useState(false);
  const [narrow, setNarrow] = useState(isNarrowScreen);
  const [mobileEditor, setMobileEditor] = useState(isMobileEditor);
  const [tocOpen, setTocOpen] = useState(() => !isNarrowScreen());
  const editorReadOnly = mobileEditor;
  const tourRef = useRef<ReturnType<typeof createTour> | null>(null);
  const tocButtonRef = useRef<HTMLButtonElement | null>(null);
  const detailLevelRef = useRef<string | null>(null);
  const challengeTemplateRef = useRef<string | null>(null);
  const [completedOverrideKey, setCompletedOverrideKey] = useState<string | null>(null);

  useEffect(() => {
    const media = window.matchMedia?.(NARROW_SCREEN_QUERY);
    if (!media) return;
    const update = () => { setNarrow(media.matches); setTocOpen(!media.matches); };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.(MOBILE_EDITOR_QUERY);
    if (!media) return;
    const update = () => setMobileEditor(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!narrow || !tocOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = document.getElementById("classic-course-contents");
    const focusFrame = window.requestAnimationFrame(() => panel?.querySelector<HTMLButtonElement>('[data-testid="classic-toc-close"]')?.focus());
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setTocOpen(false);
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')).filter((node) => node.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [narrow, tocOpen]);

  const selectLevel = useCallback((nextLevelId: string) => {
    onLevelChange(nextLevelId);
    if (narrow) setTocOpen(false);
  }, [narrow, onLevelChange]);

  const refreshOutline = useCallback(async (preferredLevel?: string) => {
    setLoading(true); setError(null);
    if (preview) {
      const next = preview.outline;
      setOutline((previous) => mergePreviewOutline(previous, next));
      const requested = preferredLevel ?? levelId;
      const exists = requested && next.levels.some((l) => l.id === requested);
      const target = exists ? requested : next.progress.currentLevelId ?? next.levels[0]?.id;
      if (target !== levelId) onLevelChange(target);
      setLoading(false);
      return;
    }
    try {
      const next = await classic.outline(course.id);
      setOutline(next);
      const requested = preferredLevel ?? levelId;
      const exists = requested && next.levels.some((l) => l.id === requested);
      const target = exists ? requested : next.progress.currentLevelId ?? next.levels.find((l) => l.status !== "locked")?.id;
      if (target !== levelId) onLevelChange(target);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [course.id, levelId, onLevelChange, preview]);

  useEffect(() => { void refreshOutline(); }, [refreshOutline]);
  // 遮罩只关心页面是否完整：目录与关卡详情 settle 后，非 c2w 课程还要等 Monaco
  // 实例创建完成再移除；运行时 wasm 下载独立进行，不参与判定。
  useEffect(() => {
    if (loading) return;
    if (error || !outline) { onContentReadyRef.current?.(); return; }
    if (!detailSettled) return;
    const needsEditor = !outline.course.c2wMode && Boolean(detail?.challenge);
    if (needsEditor && !editorMounted) return;
    onContentReadyRef.current?.();
  }, [loading, error, outline, detailSettled, detail, editorMounted]);
  useEffect(() => { if (!outline) return; if (levelId && outline.levels.some((l) => l.id === levelId)) return; const fallback = outline.progress.currentLevelId ?? outline.levels.find((l) => l.status !== "locked")?.id; if (fallback !== levelId) onLevelChange(fallback); }, [levelId, onLevelChange, outline]);

  useEffect(() => {
    setRuntimeCheckResults([]);
  }, [levelId]);

  useEffect(() => {
    if (!outline || !levelId) { detailLevelRef.current = null; setDetail(null); return; }
    const summary = outline.levels.find((l) => l.id === levelId);
    if (!summary || summary.status === "locked") { detailLevelRef.current = null; setDetail(null); setDetailSettled(true); setDetailError(summary ? t(summary.unlockReason === "condition" ? "classic.lockCondition" : "classic.lockPrevious") : t("classic.levelLocked")); return; }
    const preserveDialogueState = detailLevelRef.current === levelId;
    if (!preserveDialogueState) {
      detailLevelRef.current = null;
      setIntroDone(false);
      setIntroTrace([]);
    }
    let cancelled = false;
    setDetailSettled(false);
    setDetailLoading(true); setDetailError(null); setNotice(null);
    if (!preserveDialogueState) { setJudge(null); setOutput(""); setLastRun(null); setPendingCompletion(null); }
    const nextAttempt = loadAttemptId(course.id, levelId);
    setAttemptId(nextAttempt);
    const apply = (next: ClassicLevelDetail) => {
      if (cancelled) return;
      setDetail(next);
      const challenge = next.challenge;
      const nextLang = challenge?.lang ?? "";
      const template = challenge?.template ?? "";
      const keepCode = preserveDialogueState && challengeTemplateRef.current === template;
      if (!keepCode) {
        challengeTemplateRef.current = template;
        codeByLangRef.current = nextLang ? { [nextLang]: template } : {};
        setActiveLang(nextLang);
        setCode(template);
      } else {
        setActiveLang((prev) => prev || nextLang);
      }
      setIntroTrace([]);
      setIntroDone(preserveDialogueState ? (done) => done : !next.dialogues.intro);
    };
    if (preview) {
      const next = preview.levels[levelId];
      if (!next) {
        setDetailError(t("classic.levelLocked"));
        setDetail(null);
        setDetailLoading(false);
        setDetailSettled(true);
        return () => { cancelled = true; };
      }
      apply(next);
      detailLevelRef.current = levelId;
      setDetailLoading(false);
      setDetailSettled(true);
      return () => { cancelled = true; };
    }
    void classic.level(course.id, levelId).then(apply).catch((e) => {
      if (cancelled) return;
      if (e instanceof ApiError && e.code === "LEVEL_LOCKED") setDetailError(t("classic.levelLocked"));
      else setDetailError(e instanceof Error ? e.message : String(e));
      setDetail(null);
    }).finally(() => { if (!cancelled) { detailLevelRef.current = levelId; setDetailLoading(false); setDetailSettled(true); } });
    return () => { cancelled = true; };
  }, [course.id, levelId, outline, preview, t]);

  const c2wMode = Boolean(outline?.course.c2wMode);
  const c2wReady = c2wInspectorReady && Boolean(c2wSession?.inspector);
  const preloadLang = c2wMode || detail?.challenge?.mode === "term"
    ? ""
    : (activeLang || detail?.challenge?.lang || "");
  const visibleCode = code;
  const testCases = detail?.testCases ?? [];
  const publicCases = testCases.filter((testCase) => testCase.visibility === "public");

  useEffect(() => {
    if (!["python", "cpp", "java"].includes(preloadLang)) {
      setRuntimeState(null);
      setRuntimeReady(true);
      return;
    }
    const lang = preloadLang as "python" | "cpp" | "java";
    let alive = true;
    setRuntimeState({ phase: "downloading", loaded: 0, total: 0 });
    setRuntimeReady(false);
    const unsubscribe = prepareRuntime(lang, (state) => {
      if (!alive) return;
      if (state.phase === "ready") {
        setRuntimeState(null);
        setRuntimeReady(true);
        return;
      }
      setRuntimeState(state);
      setRuntimeReady(state.phase === "error");
    });
    return () => {
      alive = false;
      unsubscribe();
      resetRuntimePreparation(lang);
      disposeRuntime(lang);
    };
  }, [preloadLang]);

  const executeCases = useCallback(async (cases: ClassicTestCaseView[]) => {
    const challenge = detail?.challenge;
    if (!detail || !challenge) return null;
    if (c2wMode) {
      const inspector = c2wSession?.inspector;
      if (!inspector) throw new Error(t("classic.c2wNotReady"));
      if (!challenge.c2w) throw new Error(t("classic.c2wMissingCommand"));
      const cmd = shellJoin(challenge.c2w.command);
      const runs: AttemptRun[] = [];
      for (const testCase of cases) {
        const r = await inspector.exec({
          cmd,
          cwd: challenge.c2w.cwd,
          stdin: testCase.stdin ?? "",
          timeoutMs: 10_000,
        });
        runs.push({
          caseId: testCase.id, stdout: r.stdout, stderr: r.stderr,
          exitCode: typeof r.exitCode === "number" ? r.exitCode : 1,
        });
      }
      const checkResults = await inspector.checkGoals(challenge.c2w.runtimeChecks ?? []);
      return {
        runs,
        checks: Object.entries(checkResults).map(([checkId, passed]) => ({ checkId, passed })),
      };
    }
    const lang = (activeLang || challenge.lang) as any;
    const runs: AttemptRun[] = [];
    if (lang === "shell" || challenge.mode === "term") {
      const requestId = `classic-${course.id}-${levelId}-shell`;
      const canTrackProgress = typeof BroadcastChannel !== "undefined";
      const started = canTrackProgress
        ? waitForContainerStart(requestId, t("terminal.downloadTimeout"))
        : null;
      const session = await openAutomatedContainerSession(challenge.presetFiles ?? {}, { requestId });
      try {
        if (started) await started;
        for (const testCase of cases) {
          const r = await session.run({
            lang: "shell", code, stdin: testCase.stdin ?? "", files: {},
            timeoutMs: canTrackProgress ? 15_000 : 180_000,
          });
          runs.push({
            caseId: testCase.id, stdout: r.stdout ?? "", stderr: r.stderr ?? "",
            exitCode: typeof r.exitCode === "number" ? r.exitCode : 0,
          });
        }
      } finally {
        session.close();
      }
      return { runs, checks: [] as Array<{ checkId: string; passed: boolean }> };
    }
    for (const testCase of cases) {
      const r = await runCode(lang, { lang, code, stdin: testCase.stdin ?? "", files: challenge.presetFiles ?? {}, timeoutMs: 5000 });
      runs.push({
        caseId: testCase.id, stdout: r.stdout ?? "", stderr: r.stderr ?? "",
        exitCode: typeof r.exitCode === "number" ? r.exitCode : r.stderr ? 1 : 0,
      });
    }
    return { runs, checks: [] as Array<{ checkId: string; passed: boolean }> };
  }, [activeLang, c2wMode, c2wSession, code, course.id, detail, levelId, t]);

  const applyRuntimeChecks = useCallback((checks: Array<{ checkId: string; passed: boolean }>) => {
    const definitions = detail?.challenge?.c2w?.runtimeChecks ?? [];
    setRuntimeCheckResults(checks.map((check) => ({
      id: check.checkId,
      name: runtimeCheckName(check.checkId, definitions),
      passed: check.passed,
    })));
    return checks.every((check) => check.passed);
  }, [detail?.challenge?.c2w?.runtimeChecks]);

  const runLocal = useCallback(async () => {
    if (!runtimeReady) return null;
    if (!detail?.challenge) return null;
    setRunning(true); setNotice(null);
    try {
      const executed = await executeCases(publicCases);
      if (!executed) return null;
      const { runs, checks } = executed;
      const checksPassed = applyRuntimeChecks(checks);
      const results = publicCases.map((testCase, index) => verdictForCase(testCase, runs[index]!));
      const stdout = runs.map((run) => run.stdout).join("");
      const stderr = runs.map((run) => run.stderr).filter(Boolean).join("\n");
      setOutput(stdout);
      setLastRun({ stdout, stderr, exitCode: runs.some((run) => run.exitCode !== 0) ? (runs.find((run) => run.exitCode !== 0)?.exitCode ?? 1) : 0 });
      setJudge({
        passed: results.every((result) => result.passed) && checksPassed,
        score: Math.round((results.filter((result) => result.passed).length / Math.max(1, results.length)) * 100),
        total: results.length, results,
      });
      return { runs, results };
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      return null;
    } finally { setRunning(false); }
  }, [applyRuntimeChecks, detail, executeCases, publicCases, runtimeReady]);

  const submit = useCallback(async () => {
    const challenge = detail?.challenge;
    if (!runtimeReady || !detail || !challenge || !outline || !levelId) return;
    setSubmitting(true); setNotice(null);
    try {
      const executed = await executeCases(testCases);
      if (!executed) return;
      const { runs, checks } = executed;
      const checksPassed = applyRuntimeChecks(checks);
      const publicStdout = runs.filter((_, index) => testCases[index]?.visibility === "public").map((run) => run.stdout).join("");
      const publicRuns = runs.filter((_, index) => testCases[index]?.visibility === "public");
      setOutput(publicStdout);
      setLastRun({
        stdout: publicStdout,
        stderr: publicRuns.map((run) => run.stderr).filter(Boolean).join("\n"),
        exitCode: publicRuns.some((run) => run.exitCode !== 0) ? (publicRuns.find((run) => run.exitCode !== 0)?.exitCode ?? 1) : 0,
      });
      if (preview) {
        const results = testCases.map((testCase, index) => verdictForCase(testCase, runs[index]!));
        const passed = results.length > 0 && results.every((result) => result.passed) && checksPassed;
        const score = Math.round((results.filter((result) => result.passed).length / Math.max(1, results.length)) * 100);
        setJudge({ passed, score, total: results.length, results });
        const completionId = passed ? crypto.randomUUID() : undefined;
        setOutline((prev) => {
          if (!prev) return prev;
          const levels = prev.levels.map((l) => l.id === levelId ? {
            ...l,
            status: passed ? "completed" as const : "in_progress" as const,
            attemptCount: (l.attemptCount || 0) + 1,
            bestScore: Math.max(l.bestScore ?? 0, score),
            completionId: completionId ?? l.completionId,
          } : l);
          const completedLevels = levels.filter((l) => l.status === "completed");
          return {
            ...prev,
            levels,
            progress: {
              ...prev.progress,
              revision: prev.progress.revision + 1,
              currentLevelId: levelId,
              completed: completedLevels.length,
              points: completedLevels.reduce((sum, l) => sum + (l.rewardPoints ?? 0), 0),
            },
          };
        });
        if (passed) setPendingCompletion({ completionId: completionId!, outroDialogueId: detail.dialogues.outro?.id });
        return;
      }
      const codeHash = await sha256Hex(c2wMode ? JSON.stringify(challenge.c2w ?? {}) : code);
      const resp = await classic.attempt(course.id, levelId, buildClassicAttemptBody({
        attemptId, detail: { ...detail, challenge }, codeHash, introTrace, runs, checks,
      }));
      const verdict: ClassicAttemptVerdict = resp.verdict;
      setJudge({ passed: verdict.passed, score: verdict.score, total: verdict.results.length, results: verdict.results });
      if (verdict.checks) applyRuntimeChecks(verdict.checks.map((check) => ({ checkId: check.checkId, passed: check.passed })));
      setOutline((prev) => prev ? { ...prev, progress: verdict.progress, levels: prev.levels.map((l) => l.id === levelId ? { ...l, status: verdict.passed ? (verdict.outroDialogueId ? "awaiting_outro" : "completed") : (l.status === "locked" ? l.status : "in_progress"), attemptCount: (l.attemptCount || 0) + (verdict.passed ? 0 : 1), bestScore: Math.max(l.bestScore ?? 0, verdict.score), completionId: verdict.completionId ?? l.completionId } : l) } : prev);
      if (verdict.passed && verdict.completionId) {
        setPendingCompletion({ completionId: verdict.completionId, outroDialogueId: verdict.outroDialogueId });
        if (shouldClearAttempt(verdict)) clearAttemptId(course.id, levelId);
      }
      const next = nextAttemptAfterVerdict(verdict, attemptId, () => crypto.randomUUID());
      if (next !== attemptId) { setAttemptId(next); saveAttemptId(course.id, levelId, next); }
    } catch (e) {
      if (isRevisionConflict(e)) { setNotice(t("classic.revisionConflict")); await refreshOutline(levelId); }
      else setNotice(e instanceof Error ? e.message : String(e));
    } finally { setSubmitting(false); }
  }, [applyRuntimeChecks, attemptId, c2wMode, code, course.id, detail, executeCases, introTrace, levelId, outline, preview, refreshOutline, runtimeReady, t, testCases]);

  const startNarrative = useCallback(async () => {
    if (!detail || detail.challenge || !levelId) return;
    setSubmitting(true); setNotice(null);
    const completionId = crypto.randomUUID();
    if (preview) {
      if (detail.dialogues.outro) {
        setPendingCompletion({ completionId, outroDialogueId: detail.dialogues.outro.id });
      } else {
        setOutline((prev) => {
          if (!prev) return prev;
          const levels = prev.levels.map((level) => level.id === levelId
            ? { ...level, status: "completed" as const, completionId } : level);
          const completedLevels = levels.filter((level) => level.status === "completed");
          return {
            ...prev,
            levels,
            progress: {
              ...prev.progress,
              revision: prev.progress.revision + 1,
              completed: completedLevels.length,
              points: completedLevels.reduce((sum, level) => sum + (level.rewardPoints ?? 0), 0),
            },
          };
        });
      }
      setSubmitting(false);
      return;
    }
    try {
      const result = await classic.startNarrative(course.id, levelId, {
        completionId, baseRevision: detail.revision, introTrace,
      });
      if (result.outroDialogueId) setPendingCompletion({ completionId, outroDialogueId: result.outroDialogueId });
      await refreshOutline(levelId);
    } catch (e) {
      if (isRevisionConflict(e)) { setNotice(t("classic.revisionConflict")); await refreshOutline(levelId); }
      else setNotice(e instanceof Error ? e.message : String(e));
    } finally { setSubmitting(false); }
  }, [course.id, detail, introTrace, levelId, preview, refreshOutline, t]);

  const completeLevel = useCallback(async (outroTrace?: DialogueTraceEntry[]) => {
    if (!detail || !levelId || !pendingCompletion) return;
    setCompleting(true); setNotice(null);
    if (preview) {
      setOutline((prev) => {
        if (!prev) return prev;
        const levels = prev.levels.map((l) => l.id === levelId ? { ...l, status: "completed" as const, completionId: pendingCompletion.completionId } : l);
        const completedLevels = levels.filter((l) => l.status === "completed");
        return {
          ...prev,
          levels,
          progress: {
            ...prev.progress,
            revision: prev.progress.revision + 1,
            completed: completedLevels.length,
            points: completedLevels.reduce((sum, l) => sum + (l.rewardPoints ?? 0), 0),
          },
        };
      });
      setPendingCompletion(null);
      setCompleting(false);
      return;
    }
    try {
      const resp = await classic.complete(course.id, levelId, { completionId: pendingCompletion.completionId, baseRevision: outline?.progress.revision ?? detail.revision, outroTrace });
      setOutline((prev) => prev ? { ...prev, progress: resp.progress, levels: prev.levels.map((l) => l.id === levelId ? { ...l, status: "completed", completionId: resp.completion.completionId } : l) } : prev);
      clearAttemptId(course.id, levelId);
      setPendingCompletion(null);
      await refreshOutline(levelId);
    } catch (e) {
      if (isRevisionConflict(e)) { setNotice(t("classic.revisionConflict")); await refreshOutline(levelId); }
      else setNotice(e instanceof Error ? e.message : String(e));
    } finally { setCompleting(false); }
  }, [course.id, detail, levelId, outline?.progress.revision, pendingCompletion, preview, refreshOutline, t]);

  const replayTour = useCallback(() => {
    if (!detail) return;
    const steps = getClassicTourSteps(detail.dialogues.intro, t);
    if (!steps.length) return;
    const drive = () => {
      tourRef.current?.destroy();
      tourRef.current = createTour("classic", t, steps, { markSeen: false });
      tourRef.current.drive();
    };
    if (!tocOpen && steps.some((step) => step.element === '[data-tour="classic-levels"]')) {
      setTocOpen(true);
      window.setTimeout(drive, 0);
    } else drive();
  }, [detail, t, tocOpen]);

  const isLevelCompleted = useCallback((id: string) => Boolean(outline?.levels.some((level) => level.id === id && level.status === "completed")), [outline?.levels]);

  useEffect(() => {
    const challenge = detail?.challenge;
    if (!challenge?.goals?.length) { setGoals([]); return; }
    const testResults = (judge?.results ?? []).map((r) => ({ id: r.caseId, passed: !!r.passed })) as any;
    const timer = setTimeout(() => setGoals(evaluateGoals(challenge.goals as any, {
      source: code, lastRun, files: challenge.presetFiles ?? {}, testResults,
    })), 800);
    return () => clearTimeout(timer);
  }, [code, detail?.challenge, judge?.results, lastRun]);

  if (loading) return <BootStatus label={t("classic.loading")} />;
  if (error || !outline) return <div className="page-container"><section className="empty-state"><h1>{t("classic.loadFailed")}</h1><p>{error}</p><button type="button" className="button button-primary" onClick={onBack}>{t("stage.back")}</button></section></div>;

  const goalsAllDone = goals.length === 0 || goals.every((goal) => goal.done);
  const canSubmit = !!detail?.challenge && introDone && !pendingCompletion && !submitting && !running
    && runtimeReady
    && (!detail.challenge.requireAllGoals || goalsAllDone)
    && (!c2wMode || (c2wReady && Boolean(detail.challenge.c2w)));
  const runtimeProgress: ContainerStartupProgressState | null = runtimeState && runtimeState.phase !== "ready"
    ? {
      phase: runtimeState.phase,
      loaded: runtimeState.loaded,
      total: runtimeState.total,
      message: runtimeState.message,
    }
    : null;
  const showOutro = pendingCompletion?.outroDialogueId && detail?.dialogues.outro;
  const levelCompleted = Boolean(outline.levels.some((level) => level.id === levelId && level.status === "completed"));
  const activeChallenge = detail?.challenge ?? null;
  const challengeLangs = activeChallenge
    ? classicChallengeLanguages(outline.course.langs ?? [], activeChallenge)
    : [];
  const effectiveLang = (activeLang && challengeLangs.some((lang) => lang === activeLang) ? activeLang : activeChallenge?.lang) ?? "";
  const switchChallengeLang = (nextLang: string) => {
    if (!activeChallenge || nextLang === effectiveLang) return;
    codeByLangRef.current[effectiveLang] = code;
    const nextCode = codeByLangRef.current[nextLang] ?? initialClassicCode(activeChallenge, nextLang as ClassicLang);
    codeByLangRef.current[nextLang] = nextCode;
    setActiveLang(nextLang);
    setCode(nextCode);
    setLastRun(null);
    setJudge(null);
    setOutput("");
  };
  const dialogueOverride = preview?.dialogueOverride ?? null;
  const dialogueOverrideKey = dialogueOverride ? `${dialogueOverride.dialogue.id}:${dialogueOverride.run}` : null;
  const showDialogueOverride = Boolean(dialogueOverride && dialogueOverrideKey !== completedOverrideKey);
  const completeDialogueOverride = (trace: DialogueTraceEntry[]) => {
    if (!dialogueOverrideKey) return;
    setCompletedOverrideKey(dialogueOverrideKey);
    if (detail?.dialogues.intro && dialogueOverride?.dialogue.id === detail.dialogues.intro.id) {
      setIntroTrace(trace);
      setIntroDone(true);
    }
  };

  const judgeSection = activeChallenge ? (
    <section className="classic-judge card" data-tour="classic-judge">
      <div className="classic-judge-head"><h3>{t("classic.judgeArea")}</h3>{!c2wMode && editorReadOnly && <span className="muted">{t("classic.mobileReadOnly")}</span>}</div>
      <div className="classic-problem" data-tour="classic-problem">
        <h4>{t("classic.problem")}</h4>
        <MarkdownContent source={activeChallenge.description} className="classic-problem-markdown" data-testid="classic-problem-markdown" />
        {activeChallenge.hint && <MarkdownContent source={activeChallenge.hint} className="classic-problem-hint muted" />}
      </div>
      {c2wMode ? (
        <>
          <div className="classic-editor-wrap classic-terminal-wrap" data-testid="classic-c2w-terminal" data-tour="classic-editor">
            <ClassicTerminal
              key={`${course.id}:${levelId}`}
              presetFiles={activeChallenge.presetFiles ?? {}}
              requestId={`classic-${course.id}-${levelId ?? "level"}`}
              title={detail?.level.title ?? activeChallenge.title}
              inspector
              onSession={setC2wSession}
              onInspectorReady={(ready, error) => {
                setC2wInspectorReady(ready);
                setC2wInspectorError(ready ? null : error ?? null);
              }}
            />
          </div>
          {!activeChallenge.c2w && <p className="classic-c2w-hint form-message form-error" data-testid="classic-c2w-notice">{t("classic.c2wMissingCommand")}</p>}
          {activeChallenge.c2w && !c2wReady && (
            c2wInspectorError
              ? <p className="classic-c2w-hint form-message form-error" data-testid="classic-c2w-notice">{t("classic.c2wInspectorFailed", { message: c2wInspectorError })}</p>
              : <p className="classic-c2w-hint muted" data-testid="classic-c2w-notice">{t("classic.c2wNotReady")}</p>
          )}
        </>
      ) : (
        <>
          {challengeLangs.length > 1 && (
            <div className="classic-lang-switch" role="group" aria-label={t("classic.language")} data-testid="classic-lang-switch">
              {challengeLangs.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  className={`button button-small${lang === effectiveLang ? " button-primary" : " button-outline"}`}
                  aria-pressed={lang === effectiveLang}
                  data-testid={`classic-lang-${lang}`}
                  onClick={() => switchChallengeLang(lang)}
                >{LANG_LABEL[lang] ?? lang}</button>
              ))}
            </div>
          )}
          <div className="classic-editor-wrap" data-tour="classic-editor">
            <LazyCodeEditor value={visibleCode} onChange={setCode} language={effectiveLang as any} readOnly={editorReadOnly} onReady={() => setEditorMounted(true)} />
            {editorReadOnly && <div className="classic-editor-overlay">{t("classic.editOnDesktop")}</div>}
          </div>
        </>
      )}
      <div className="classic-actions" data-tour="classic-actions">
        <button type="button" className="button button-outline" data-testid="classic-run"
          disabled={running || submitting || !runtimeReady || (c2wMode && !c2wReady)} onClick={() => void runLocal()}><Play size={16} />{running ? t("classic.running") : t("classic.run")}</button>
        <button type="button" className="button button-primary" data-testid="classic-submit"
          disabled={!canSubmit} onClick={() => void submit()}><Send size={16} />{submitting ? t("classic.submitting") : t("classic.submit")}</button>
      </div>
      {notice && <p className="form-message form-error" role="status">{notice}</p>}
      <div data-tour="classic-goals">
        <GoalPanel goals={goals} allDone={goalsAllDone} required={!!activeChallenge.requireAllGoals} />
      </div>
      <div data-tour="classic-testcases">
        <ClassicTestCaseCards testCases={testCases} results={judge?.results} />
      </div>
      {c2wMode && runtimeCheckResults.length > 0 && (
        <div className="classic-runtime-checks" data-testid="classic-c2w-checks">
          <h4>{t("classic.runtimeChecks")}</h4>
          <ul>
            {runtimeCheckResults.map((check) => (
              <li key={check.id} className={check.passed ? "is-passed" : "is-failed"}>
                <span>{check.name}</span>
                <strong>{check.passed ? t("classic.casePassed") : t("classic.caseFailed")}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div data-tour="classic-judge-result">
        <JudgePanel
        lastRun={{ stdout: output, stderr: "", exitCode: 0 }}
        result={judge ? {
          passed: judge.passed,
          score: judge.score,
          total: judge.total,
          firstFailure: judge.results.find((r) => !r.passed && r.visibility === "public" && (r.expected !== undefined || r.actual !== undefined)) ? {
            id: judge.results.find((r) => !r.passed && r.visibility === "public")?.caseId ?? "",
            name: publicCases.find((c) => c.id === judge.results.find((r) => !r.passed && r.visibility === "public")?.caseId)?.name ?? "",
            expected: String(judge.results.find((r) => !r.passed && r.visibility === "public")?.expected ?? ""),
            actual: String(judge.results.find((r) => !r.passed && r.visibility === "public")?.actual ?? ""),
            diff: Array.isArray(judge.results.find((r) => !r.passed && r.visibility === "public")?.diff) ? (judge.results.find((r) => !r.passed && r.visibility === "public")?.diff ?? []) : [],
          } as any : undefined,
          results: judge.results.filter((r) => r.visibility === "public").map((r) => ({
            id: r.caseId,
            name: publicCases.find((c) => c.id === r.caseId)?.name ?? r.caseId,
            passed: !!r.passed,
            reason: r.reason ?? (r.passed ? "ok" : "output"),
          })),
        } as any : null}
        />
      </div>
    </section>
  ) : null;

  return (
    <div className="page-container classic-page">
      <div className="page-head-row">
        <div>
          <p className="eyebrow">{t("classic.eyebrow")}</p>
          <h1 className="page-title">{outline.course.title}</h1>
          <p className="page-subtitle">{t("classic.progress", { completed: outline.progress.completed, total: outline.progress.total, points: outline.progress.points })}</p>
        </div>
        <div className="classic-head-actions">
          {dialogueControls && <>
            <button type="button" className={`button button-small${dialogueControls.mode === "auto" ? " button-primary" : " button-outline"}`}
              data-testid="classic-dialogue-mode-toggle" aria-pressed={dialogueControls.mode === "auto"}
              onClick={() => dialogueControls.setMode(dialogueControls.mode === "manual" ? "auto" : "manual")}>
              {dialogueControls.mode === "auto" ? t("classic.dialogueAuto") : t("classic.dialogueManual")}
            </button>
            <button type="button" className="button button-outline button-small" data-testid="classic-dialogue-skip"
              disabled={!dialogueControls.canSkip} onClick={dialogueControls.skip}>{t("classic.dialogueSkip")}</button>
          </>}
          <button ref={tocButtonRef} type="button" className="button button-outline classic-toc-toggle" data-testid="classic-toc-toggle" aria-controls="classic-course-contents" aria-expanded={tocOpen} onClick={() => setTocOpen((open) => !open)}>
            <ListTree size={16} aria-hidden="true" />{t("classic.contents")}
          </button>
          {!isPreview && <button type="button" className="button button-ghost" data-testid="tour-replay" onClick={replayTour}>{t("tour.replay")}</button>}
          {!isPreview && <button type="button" className="button button-outline" onClick={onBack}><ArrowLeft size={16} />{t("stage.back")}</button>}
        </div>
      </div>

      <div className={`classic-layout${tocOpen ? "" : " is-contents-collapsed"}`}>
        <ClassicCourseContents outline={outline} levelId={levelId} open={tocOpen} onClose={() => setTocOpen(false)} onLevelChange={selectLevel} />

        <main className="classic-main">
          {!levelId && <section className="empty-state"><p>{t("classic.selectLevel")}</p></section>}
          {detailLoading && <BootStatus label={t("classic.loading")} inline />}
          {!detailLoading && detailError && <section className="empty-state" data-testid="classic-level-error"><h2>{t("classic.levelLocked")}</h2><p>{detailError}</p></section>}
          {!detailLoading && detail && (
            <>
              <section className="classic-level-head" data-tour="classic-level-head">
                <p className="eyebrow">{c2wMode && activeChallenge ? t("classic.c2wMode") : activeChallenge ? LANG_LABEL[effectiveLang] ?? effectiveLang : t("classic.narrativeBadge")}</p>
                <h2>{detail.level.title}</h2>
                <MarkdownContent source={activeChallenge?.description ?? detail.level.objective} className="classic-level-description" />
              </section>

              {detail.level.teacherContent?.trim() && (
                <section className="classic-document" data-testid="classic-document" data-tour="classic-document">
                  <h3>{t("classic.documentTitle")}</h3>
                  <MarkdownContent source={detail.level.teacherContent} className="classic-document-content" />
                </section>
              )}

              {showDialogueOverride && dialogueOverride && (
                <section className="classic-dialogue-preview" data-testid="classic-preview-dialogue">
                  <ClassicDialoguePlayer key={dialogueOverrideKey} courseId={course.id} speakers={detail.speakers} dialogue={dialogueOverride.dialogue} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={completeDialogueOverride} placeholder={judgeSection} onControls={setDialogueControls} />
                </section>
              )}

              {!showDialogueOverride && (
                <>
                  {!introDone && detail.dialogues.intro && (
                    <ClassicDialoguePlayer courseId={course.id} speakers={detail.speakers} dialogue={detail.dialogues.intro} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={(trace) => { setIntroTrace(trace); setIntroDone(true); }} placeholder={judgeSection} onControls={setDialogueControls} />
                  )}

                  {introDone && showOutro && detail.dialogues.outro && (
                    <ClassicDialoguePlayer courseId={course.id} speakers={detail.speakers} dialogue={detail.dialogues.outro} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={(trace) => { void completeLevel(trace); }} placeholder={judgeSection} onControls={setDialogueControls} />
                  )}

                  {introDone && pendingCompletion && !showOutro && (
                    <section className="classic-complete card">
                      <p>{t("classic.completedLevel")}</p>
                      <button type="button" className="button button-primary" disabled={completing} onClick={() => void completeLevel()}>{completing ? t("classic.completing") : t("classic.completeOutro")}</button>
                    </section>
                  )}

                  {introDone && !pendingCompletion && activeChallenge && !showOutro && judgeSection}

                  {introDone && !pendingCompletion && !activeChallenge && (
                    <section className="classic-complete card" data-testid="classic-narrative-complete">
                      <h3>{t("classic.narrativeTitle")}</h3>
                      {levelCompleted ? (
                        <p>{t("classic.completedLevel")}</p>
                      ) : (
                        <>
                          <p>{t("classic.narrativeHint")}</p>
                          <button type="button" className="button button-primary" data-testid="classic-complete-narrative"
                            disabled={submitting} onClick={() => void startNarrative()}>
                            {submitting ? t("classic.completing") : t("classic.completeNarrative")}
                          </button>
                        </>
                      )}
                      {notice && <p className="form-message form-error" role="status">{notice}</p>}
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>
      {narrow && tocOpen && <button type="button" className="classic-toc-backdrop" tabIndex={-1} aria-hidden="true" data-testid="classic-toc-backdrop" onClick={() => setTocOpen(false)} />}
      {runtimeProgress && <ContainerStartupProgress kind="runtime" progress={runtimeProgress} />}
    </div>
  );
}