import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Lock, Play, Send } from "lucide-react";
import { ApiError, classic, type ClassicAttemptVerdict, type ClassicLevelDetail, type ClassicOutline, type CourseInfo } from "../api";
import { buildClassicAttemptBody, isRevisionConflict, nextAttemptAfterVerdict, shouldClearAttempt } from "../classic-helpers";
import { runCode } from "../runners";
import { useI18n } from "../i18n/I18nProvider";
import { CodeEditor } from "./CodeEditor";
import { GoalPanel } from "./GoalPanel";
import { JudgePanel } from "./JudgePanel";
import { ClassicDialoguePlayer, type DialogueTraceEntry } from "./ClassicDialoguePlayer";
import "driver.js/dist/driver.css";
import { createTour, getClassicTourSteps, hasSeenTour, shouldAutoStartTour } from "../tour";

type JudgeResult = { passed: boolean; score: number; total: number; results: Array<any> };
const LANG_LABEL: Record<string, string> = { javascript: "JavaScript", python: "Python", java: "Java", cpp: "C/C++", shell: "Shell" };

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

export function ClassicCoursePage({ course, levelId, onBack, onLevelChange }: { course: CourseInfo; levelId?: string; onBack: () => void; onLevelChange: (levelId?: string) => void }) {
  const { t } = useI18n();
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
  const mobile = typeof window !== "undefined" && window.matchMedia?.("(max-width: 900px)").matches;
  const editorReadOnly = mobile;
  const tourRef = useRef<ReturnType<typeof createTour> | null>(null);

  const refreshOutline = useCallback(async (preferredLevel?: string) => {
    setLoading(true); setError(null);
    try {
      const next = await classic.outline(course.id);
      setOutline(next);
      const requested = preferredLevel ?? levelId;
      const exists = requested && next.levels.some((l) => l.id === requested);
      const target = exists ? requested : next.progress.currentLevelId ?? next.levels.find((l) => l.status !== "locked")?.id;
      if (target !== levelId) onLevelChange(target);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [course.id, levelId, onLevelChange]);

  useEffect(() => { void refreshOutline(); }, [refreshOutline]);
  useEffect(() => { if (!outline) return; if (levelId && outline.levels.some((l) => l.id === levelId)) return; const fallback = outline.progress.currentLevelId ?? outline.levels.find((l) => l.status !== "locked")?.id; if (fallback !== levelId) onLevelChange(fallback); }, [levelId, onLevelChange, outline]);

  useEffect(() => {
    if (!outline || !levelId) { setDetail(null); return; }
    const summary = outline.levels.find((l) => l.id === levelId);
    if (!summary || summary.status === "locked") { setDetail(null); setDetailError(summary ? t(summary.unlockReason === "condition" ? "classic.lockCondition" : "classic.lockPrevious") : t("classic.levelLocked")); return; }
    let cancelled = false;
    setDetailLoading(true); setDetailError(null); setJudge(null); setOutput(""); setNotice(null); setPendingCompletion(null);
    const nextAttempt = loadAttemptId(course.id, levelId);
    setAttemptId(nextAttempt);
    void classic.level(course.id, levelId).then((next) => {
      if (cancelled) return;
      setDetail(next);
      setCode(next.challenge.template ?? "");
      setIntroTrace([]);
      setIntroDone(!next.dialogues.intro);
    }).catch((e) => {
      if (cancelled) return;
      if (e instanceof ApiError && e.code === "LEVEL_LOCKED") setDetailError(t("classic.levelLocked"));
      else setDetailError(e instanceof Error ? e.message : String(e));
      setDetail(null);
    }).finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [course.id, levelId, outline, t]);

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
        const normalize = (v: string, mode: string) => {
          let s = (v ?? "").replace(/\r\n/g, "\n");
          if (mode === "ws") s = s.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trimEnd()).join("\n").replace(/\n+$/g, "");
          if (mode === "eol") s = s.replace(/\n+$/g, "");
          return s;
        };
        const mode = String((testCase as any).mode ?? "exact");
        const passed = !r.stderr && normalize(r.stdout ?? "", mode) === normalize(testCase.expected ?? "", mode);
        results.push({ caseId: testCase.id, visibility: "public", passed, reason: r.stderr ? "stderr" : passed ? "ok" : "output", actual: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode, expected: testCase.expected, name: testCase.name, mode });
      }
      setOutput(stdoutAll);
      setJudge({ passed: results.every((r) => r.passed), score: Math.round((results.filter((r) => r.passed).length / Math.max(1, results.length)) * 100), total: results.length, results });
      return { runs };
    } finally { setRunning(false); }
  }, [code, detail, publicCases]);

  const submit = useCallback(async () => {
    if (!detail || !outline || !levelId) return;
    setSubmitting(true); setNotice(null);
    try {
      const local = await runLocal();
      if (!local) return;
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
  }, [attemptId, code, course.id, detail, introTrace, levelId, outline, publicCases, refreshOutline, runLocal, t]);

  const completeLevel = useCallback(async (outroTrace?: DialogueTraceEntry[]) => {
    if (!detail || !levelId || !pendingCompletion) return;
    setCompleting(true); setNotice(null);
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
  }, [course.id, detail, levelId, outline?.progress.revision, pendingCompletion, refreshOutline, t]);

  useEffect(() => {
    if (loading || !outline || !detail || !introDone || !shouldAutoStartTour("classic")) return;
    const steps = getClassicTourSteps(t);
    if (steps.length === 0 || hasSeenTour("classic")) return;
    const timer = window.setTimeout(() => {
      tourRef.current?.destroy();
      tourRef.current = createTour("classic", t, steps);
      tourRef.current.drive();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [detail, introDone, loading, outline, t]);

  const replayTour = useCallback(() => {
    const steps = getClassicTourSteps(t);
    if (!steps.length) return;
    tourRef.current?.destroy();
    tourRef.current = createTour("classic", t, steps, { markSeen: false });
    tourRef.current.drive();
  }, [t]);

  if (loading) return <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("classic.loading")}</p></div>;
  if (error || !outline) return <div className="page-container"><section className="empty-state"><h1>{t("classic.loadFailed")}</h1><p>{error}</p><button type="button" className="button button-primary" onClick={onBack}>{t("stage.back")}</button></section></div>;

  const canSubmit = !!detail && introDone && !pendingCompletion && !submitting && !running;
  const showOutro = pendingCompletion?.outroDialogueId && detail?.dialogues.outro;

  return (
    <div className="page-container classic-page">
      <div className="page-head-row">
        <div>
          <p className="eyebrow">{t("classic.eyebrow")}</p>
          <h1 className="page-title">{outline.course.title}</h1>
          <p className="page-subtitle">{t("classic.progress", { completed: outline.progress.completed, total: outline.progress.total, points: outline.progress.points })}</p>
        </div>
        <div className="classic-head-actions">
          <button type="button" className="button button-ghost" data-testid="tour-replay" onClick={replayTour}>{t("tour.replay")}</button>
          <button type="button" className="button button-outline" onClick={onBack}><ArrowLeft size={16} />{t("stage.back")}</button>
        </div>
      </div>

      <div className="classic-layout">
        <aside className="classic-sidebar" data-tour="classic-levels">
          {outline.chapters.map((chapter) => (
            <section key={chapter.id} className="classic-chapter">
              <h2>{chapter.title}</h2>
              {chapter.summary && <p className="muted">{chapter.summary}</p>}
              <div className="classic-level-list">
                {chapter.levelIds.map((id) => outline.levels.find((l) => l.id === id)).filter(Boolean).map((level) => {
                  const selected = level!.id === levelId;
                  const locked = level!.status === "locked";
                  return (
                    <button key={level!.id} type="button" data-testid={`classic-level-${level!.id}`} data-tour={level!.order === 1 ? "classic-level-card" : undefined}
                      className={`classic-level-card ${selected ? "is-selected" : ""} ${locked ? "is-locked" : ""}`}
                      onClick={() => onLevelChange(level!.id)}>
                      <div className="classic-level-top">
                        <span className="classic-level-title">{level!.order}. {level!.title}</span>
                        <span className={`classic-status classic-status-${level!.status}`}>{t(level!.status === "completed" ? "classic.status.completed" : level!.status === "awaiting_outro" ? "classic.status.awaitingOutro" : level!.status === "in_progress" ? "classic.status.inProgress" : "classic.status.locked")}</span>
                      </div>
                      <p className="muted">{level!.objective}</p>
                      <div className="classic-level-meta">
                        <span>{LANG_LABEL[level!.lang] ?? level!.lang}</span>
                        <span>{t("classic.points", { points: level!.rewardPoints })}</span>
                        <span>{t("classic.attempts", { count: level!.attemptCount })}</span>
                        {typeof level!.bestScore === "number" && <span>{t("classic.bestScore", { score: level!.bestScore })}</span>}
                      </div>
                      {locked && <div className="classic-lock-reason"><Lock size={14} /> {t(level!.unlockReason === "condition" ? "classic.lockCondition" : "classic.lockPrevious")}</div>}
                      {outline.progress.currentLevelId === level!.id && <span className="classic-current">{t("classic.current")}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </aside>

        <main className="classic-main">
          {!levelId && <section className="empty-state"><p>{t("classic.selectLevel")}</p></section>}
          {detailLoading && <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("classic.loading")}</p></div>}
          {!detailLoading && detailError && <section className="empty-state" data-testid="classic-level-error"><h2>{t("classic.levelLocked")}</h2><p>{detailError}</p></section>}
          {!detailLoading && detail && (
            <>
              <section className="classic-level-head">
                <p className="eyebrow">{LANG_LABEL[detail.challenge.lang] ?? detail.challenge.lang}</p>
                <h2>{detail.level.title}</h2>
                <p>{detail.challenge.description}</p>
              </section>

              {!introDone && detail.dialogues.intro && (
                <ClassicDialoguePlayer dialogue={detail.dialogues.intro} variables={outline.progress.variables} onComplete={(trace) => { setIntroTrace(trace); setIntroDone(true); }} />
              )}

              {introDone && showOutro && detail.dialogues.outro && (
                <ClassicDialoguePlayer dialogue={detail.dialogues.outro} variables={outline.progress.variables} onComplete={(trace) => { void completeLevel(trace); }} />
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
                    <p>{detail.challenge.description}</p>
                    {detail.challenge.hint && <p className="muted">{detail.challenge.hint}</p>}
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
        </main>
      </div>
    </div>
  );
}