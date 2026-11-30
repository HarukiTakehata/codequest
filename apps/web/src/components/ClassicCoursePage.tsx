import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ListTree, Play, Send } from "lucide-react";
import { MarkdownContent } from "@codequest/markdown-ui";
import { compareOutput, type DiffMode } from "@codequest/judge";
import { ApiError, classic, type ClassicAttemptVerdict, type ClassicDialogue, type ClassicLevelDetail, type ClassicOutline, type CourseInfo } from "../api";
import { buildClassicAttemptBody, isRevisionConflict, nextAttemptAfterVerdict, shouldClearAttempt } from "../classic-helpers";
import { runCode } from "../runners";
import { useI18n } from "../i18n/I18nProvider";
import { CodeEditor } from "./CodeEditor";
import { GoalPanel } from "./GoalPanel";
import { JudgePanel } from "./JudgePanel";
import { ClassicDialoguePlayer, type DialogueTraceEntry } from "./ClassicDialoguePlayer";
import { ClassicCourseContents } from "./ClassicCourseContents";
import "driver.js/dist/driver.css";
import { createTour, getClassicTourSteps, hasSeenTour, shouldAutoStartTour } from "../tour";

type JudgeResult = { passed: boolean; score: number; total: number; results: Array<any> };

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

const LANG_LABEL: Record<string, string> = { javascript: "JavaScript", python: "Python", java: "Java", cpp: "C/C++", shell: "Shell" };
const NARROW_SCREEN_QUERY = "(max-width: 900px)";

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

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function attemptKey(courseId: string, levelId: string) { return `codequest:classic:attempt:${courseId}:${levelId}`; }
function loadAttemptId(courseId: string, levelId: string) {
  try { return sessionStorage.getItem(attemptKey(courseId, levelId)) || crypto.randomUUID(); } catch { return crypto.randomUUID(); }
}
function saveAttemptId(courseId: string, levelId: string, id: string) { try { sessionStorage.setItem(attemptKey(courseId, levelId), id); } catch {} }
function clearAttemptId(courseId: string, levelId: string) { try { sessionStorage.removeItem(attemptKey(courseId, levelId)); } catch {} }

export function ClassicCoursePage({ course, levelId, onBack, onLevelChange, preview }: {
  course: CourseInfo;
  levelId?: string;
  onBack: () => void;
  onLevelChange: (levelId?: string) => void;
  preview?: ClassicPreviewSession;
}) {
  const { t } = useI18n();
  const isPreview = Boolean(preview);
  const [outline, setOutline] = useState<ClassicOutline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClassicLevelDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [introDone, setIntroDone] = useState(false);
  const [introTrace, setIntroTrace] = useState<DialogueTraceEntry[]>([]);
  const [output, setOutput] = useState("");
  const [judge, setJudge] = useState<JudgeResult | null>(null);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState("");
  const [pendingCompletion, setPendingCompletion] = useState<{ completionId: string; outroDialogueId?: string } | null>(null);
  const [completing, setCompleting] = useState(false);
  const [narrow, setNarrow] = useState(isNarrowScreen);
  const [tocOpen, setTocOpen] = useState(() => !isNarrowScreen());
  const editorReadOnly = narrow;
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
  useEffect(() => { if (!outline) return; if (levelId && outline.levels.some((l) => l.id === levelId)) return; const fallback = outline.progress.currentLevelId ?? outline.levels.find((l) => l.status !== "locked")?.id; if (fallback !== levelId) onLevelChange(fallback); }, [levelId, onLevelChange, outline]);

  useEffect(() => {
    if (!outline || !levelId) { detailLevelRef.current = null; setDetail(null); return; }
    const summary = outline.levels.find((l) => l.id === levelId);
    if (!summary || summary.status === "locked") { detailLevelRef.current = null; setDetail(null); setDetailError(summary ? t(summary.unlockReason === "condition" ? "classic.lockCondition" : "classic.lockPrevious") : t("classic.levelLocked")); return; }
    const preserveDialogueState = detailLevelRef.current === levelId;
    if (!preserveDialogueState) {
      detailLevelRef.current = null;
      setIntroDone(false);
      setIntroTrace([]);
    }
    let cancelled = false;
    setDetailLoading(true); setDetailError(null); setNotice(null);
    if (!preserveDialogueState) { setJudge(null); setOutput(""); setPendingCompletion(null); }
    const nextAttempt = loadAttemptId(course.id, levelId);
    setAttemptId(nextAttempt);
    const apply = (next: ClassicLevelDetail) => {
      if (cancelled) return;
      setDetail(next);
      const template = next.challenge.template ?? "";
      setCode((previous) => {
        if (preserveDialogueState && challengeTemplateRef.current === template) return previous;
        challengeTemplateRef.current = template;
        return template;
      });
      setIntroTrace([]);
      setIntroDone(preserveDialogueState ? (done) => done : !next.dialogues.intro);
    };
    if (preview) {
      const next = preview.levels[levelId];
      if (!next) {
        setDetailError(t("classic.levelLocked"));
        setDetail(null);
        setDetailLoading(false);
        return () => { cancelled = true; };
      }
      apply(next);
      detailLevelRef.current = levelId;
      setDetailLoading(false);
      return () => { cancelled = true; };
    }
    void classic.level(course.id, levelId).then(apply).catch((e) => {
      if (cancelled) return;
      if (e instanceof ApiError && e.code === "LEVEL_LOCKED") setDetailError(t("classic.levelLocked"));
      else setDetailError(e instanceof Error ? e.message : String(e));
      setDetail(null);
    }).finally(() => { if (!cancelled) { detailLevelRef.current = levelId; setDetailLoading(false); } });
    return () => { cancelled = true; };
  }, [course.id, levelId, outline, preview, t]);

  const visibleCode = code;
  const publicCases = detail?.publicJudge.cases ?? [];

  const runLocal = useCallback(async () => {
    if (!detail) return null;
    setRunning(true); setNotice(null);
    try {
      const lang = detail.challenge.lang as any;
      const runs: Array<{ caseId: string; stdout: string; stderr: string; exitCode: number }> = [];
      const results: any[] = [];
      let stdoutAll = "";
      for (const testCase of publicCases) {
        const r = await runCode(lang, { lang, code, stdin: testCase.stdin ?? "", files: detail.challenge.presetFiles ?? {}, timeoutMs: 5000 });
        runs.push({ caseId: testCase.id, stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: typeof r.exitCode === "number" ? r.exitCode : r.stderr ? 1 : 0 });
        stdoutAll += r.stdout ?? "";
        const mode = String((testCase as any).mode ?? "eol") as DiffMode;
        const normalizedMode: DiffMode = ["exact", "eol", "ws", "regex-line", "numeric-tol"].includes(mode) ? mode : "eol";
        const diff = compareOutput(String(testCase.expected ?? ""), r.stdout ?? "", normalizedMode);
        const passed = !r.stderr && diff.length === 0;
        results.push({ caseId: testCase.id, visibility: "public", passed, reason: r.stderr ? "stderr" : passed ? "ok" : "output", actual: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode, expected: testCase.expected, name: testCase.name, mode, diff });
      }
      setOutput(stdoutAll);
      setJudge({ passed: results.every((r) => r.passed), score: Math.round((results.filter((r) => r.passed).length / Math.max(1, results.length)) * 100), total: results.length, results });
      return { runs, results };
    } finally { setRunning(false); }
  }, [code, detail, publicCases]);

  const submit = useCallback(async () => {
    if (!detail || !outline || !levelId) return;
    setSubmitting(true); setNotice(null);
    try {
      const local = await runLocal();
      if (!local) return;
      if (preview) {
        const passed = local.results.length > 0 && local.results.every((r) => r.passed);
        const score = Math.round((local.results.filter((r) => r.passed).length / Math.max(1, local.results.length)) * 100);
        setJudge({ passed, score, total: local.results.length, results: local.results });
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
      const codeHash = await sha256Hex(code);
      const resp = await classic.attempt(course.id, levelId, buildClassicAttemptBody({
        attemptId, detail, codeHash, introTrace, runs: local.runs,
      }));
      const verdict: ClassicAttemptVerdict = resp.verdict;
      setJudge({ passed: verdict.passed, score: verdict.score, total: verdict.results.length, results: verdict.results.map((r) => ({ ...r, name: publicCases.find((c) => c.id === r.caseId)?.name ?? r.caseId })) });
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
  }, [attemptId, code, course.id, detail, introTrace, levelId, outline, preview, publicCases, refreshOutline, runLocal, t]);

  const completeLevel = useCallback(async (outroTrace?: DialogueTraceEntry[]) => {
    if (!detail || !levelId || !pendingCompletion) return;
    setCompleting(true); setNotice(null);
    if (preview) {
      setOutline((prev) => prev ? {
        ...prev,
        levels: prev.levels.map((l) => l.id === levelId ? { ...l, status: "completed" as const, completionId: pendingCompletion.completionId } : l),
      } : prev);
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

  useEffect(() => {
    if (isPreview || loading || !outline || !detail || !introDone || !shouldAutoStartTour("classic")) return;
    const steps = getClassicTourSteps(detail.dialogues.intro, t);
    if (steps.length === 0 || hasSeenTour("classic")) return;
    const timer = window.setTimeout(() => {
      tourRef.current?.destroy();
      tourRef.current = createTour("classic", t, steps);
      tourRef.current.drive();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [detail, introDone, isPreview, loading, outline, t]);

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

  if (loading) return <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("classic.loading")}</p></div>;
  if (error || !outline) return <div className="page-container"><section className="empty-state"><h1>{t("classic.loadFailed")}</h1><p>{error}</p><button type="button" className="button button-primary" onClick={onBack}>{t("stage.back")}</button></section></div>;

  const canSubmit = !!detail && introDone && !pendingCompletion && !submitting && !running;
  const showOutro = pendingCompletion?.outroDialogueId && detail?.dialogues.outro;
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

  return (
    <div className="page-container classic-page">
      <div className="page-head-row">
        <div>
          <p className="eyebrow">{t("classic.eyebrow")}</p>
          <h1 className="page-title">{outline.course.title}</h1>
          <p className="page-subtitle">{t("classic.progress", { completed: outline.progress.completed, total: outline.progress.total, points: outline.progress.points })}</p>
        </div>
        <div className="classic-head-actions">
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
          {detailLoading && <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("classic.loading")}</p></div>}
          {!detailLoading && detailError && <section className="empty-state" data-testid="classic-level-error"><h2>{t("classic.levelLocked")}</h2><p>{detailError}</p></section>}
          {!detailLoading && detail && (
            <>
              <section className="classic-level-head">
                <p className="eyebrow">{LANG_LABEL[detail.challenge.lang] ?? detail.challenge.lang}</p>
                <h2>{detail.level.title}</h2>
                <MarkdownContent source={detail.challenge.description} className="classic-level-description" />
              </section>

              {showDialogueOverride && dialogueOverride && (
                <section className="classic-dialogue-preview" data-testid="classic-preview-dialogue">
                  <ClassicDialoguePlayer key={dialogueOverrideKey} courseId={course.id} speakers={detail.speakers} dialogue={dialogueOverride.dialogue} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={completeDialogueOverride} />
                </section>
              )}

              {!showDialogueOverride && (
                <>
                  {!introDone && detail.dialogues.intro && (
                    <ClassicDialoguePlayer courseId={course.id} speakers={detail.speakers} dialogue={detail.dialogues.intro} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={(trace) => { setIntroTrace(trace); setIntroDone(true); }} />
                  )}

                  {introDone && showOutro && detail.dialogues.outro && (
                    <ClassicDialoguePlayer courseId={course.id} speakers={detail.speakers} dialogue={detail.dialogues.outro} media={detail.media} mediaUrls={preview?.mediaUrls} variables={outline.progress.variables} isCompleted={isLevelCompleted} onComplete={(trace) => { void completeLevel(trace); }} />
                  )}

                  {introDone && pendingCompletion && !showOutro && (
                    <section className="classic-complete card">
                      <p>{t("classic.completedLevel")}</p>
                      <button type="button" className="button button-primary" disabled={completing} onClick={() => void completeLevel()}>{completing ? t("classic.completing") : t("classic.completeOutro")}</button>
                    </section>
                  )}

                  {introDone && !pendingCompletion && (
                    <section className="classic-judge card" data-tour="classic-judge">
                      <div className="classic-judge-head"><h3>{t("classic.judgeArea")}</h3>{editorReadOnly && <span className="muted">{t("classic.mobileReadOnly")}</span>}</div>
                      <div className="classic-problem">
                        <h4>{t("classic.problem")}</h4>
                        <MarkdownContent source={detail.challenge.description} className="classic-problem-markdown" data-testid="classic-problem-markdown" />
                        {detail.challenge.hint && <MarkdownContent source={detail.challenge.hint} className="classic-problem-hint muted" />}
                      </div>
                      <div className="classic-editor-wrap">
                        <CodeEditor value={visibleCode} onChange={setCode} language={detail.challenge.lang as any} readOnly={editorReadOnly} />
                        {editorReadOnly && <div className="classic-editor-overlay">{t("classic.editOnDesktop")}</div>}
                      </div>
                      <div className="classic-actions">
                        <button type="button" className="button button-outline" data-testid="classic-run" disabled={running || submitting} onClick={() => void runLocal()}><Play size={16} />{running ? t("classic.running") : t("classic.run")}</button>
                        <button type="button" className="button button-primary" data-testid="classic-submit" disabled={!canSubmit} onClick={() => void submit()}><Send size={16} />{submitting ? t("classic.submitting") : t("classic.submit")}</button>
                      </div>
                      {notice && <p className="form-message form-error" role="status">{notice}</p>}
                      <GoalPanel goals={(detail.challenge.goals ?? []).map((g: any) => ({ ...g, done: false }))} allDone={false} required={!!detail.challenge.requireAllGoals} />
                      <section className="classic-public-cases">
                        <h4>{t("classic.publicCases")}</h4>
                        <ul>{publicCases.map((c) => <li key={c.id}><strong>{c.name}</strong> <code>{c.stdin || "∅"}</code> <span aria-hidden="true">-&gt;</span> <code>{c.expected}</code></li>)}</ul>
                      </section>
                      <JudgePanel
                        lastRun={{ stdout: output, stderr: "", exitCode: 0 }}
                        result={judge ? {
                          passed: judge.passed,
                          score: judge.score,
                          total: judge.total,
                          firstFailure: judge.results.find((r) => !r.passed && r.visibility === "public" && (r.expected !== undefined || r.actual !== undefined)) ? {
                            id: judge.results.find((r) => !r.passed && r.visibility === "public")?.caseId ?? "",
                            name: judge.results.find((r) => !r.passed && r.visibility === "public")?.name ?? "",
                            expected: String(judge.results.find((r) => !r.passed && r.visibility === "public")?.expected ?? ""),
                            actual: String(judge.results.find((r) => !r.passed && r.visibility === "public")?.actual ?? ""),
                            diff: Array.isArray(judge.results.find((r) => !r.passed && r.visibility === "public")?.diff) ? judge.results.find((r) => !r.passed && r.visibility === "public").diff : [],
                          } as any : undefined,
                          results: judge.results.map((r, idx) => ({ id: r.caseId, name: r.visibility === "public" ? (r.name ?? r.caseId) : t("classic.hiddenCaseName", { number: idx + 1 }), passed: !!r.passed, reason: r.reason ?? (r.passed ? "ok" : "output") })),
                        } as any : null}
                      />
                      {judge && <div className="classic-hidden-summary">{t("classic.hiddenCases", { passed: judge.results.filter((r) => r.visibility !== "public" && r.passed).length, total: judge.results.filter((r) => r.visibility !== "public").length })}</div>}
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>
      {narrow && tocOpen && <button type="button" className="classic-toc-backdrop" tabIndex={-1} aria-hidden="true" data-testid="classic-toc-backdrop" onClick={() => setTocOpen(false)} />}
    </div>
  );
}