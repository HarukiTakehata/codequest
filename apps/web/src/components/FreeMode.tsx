import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Code2, FlaskConical, Play, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { judge, type DiffMode, type JudgeResult } from "@codequest/judge";
import type { AutomatedContainerSession } from "@codequest/runtime-shell/src/container-runtime";
import { freeform } from "../api";
import { buildFreeJudgeConfig, DEFAULT_FREE_TESTCASES, isFactoryFreeSample, type FreeTestCase } from "../free";
import { runCode, disposeRuntime, type ExtendedRun } from "../runners";
import { prepareRuntime, resetRuntimePreparation, type RuntimePreparationState } from "../runtime-session";
import { LANG_IDS } from "../editor-languages";
import type { MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nProvider";
import { LazyCodeEditor } from "./LazyCodeEditor";
import { JudgePanel } from "./JudgePanel";
import { ContainerStartupProgress, type ContainerStartupProgressState } from "./ContainerStartupProgress";

type Lang = "javascript" | "python" | "cpp" | "shell" | "java";
const LANGS: { id: Lang; label: string }[] = [
  { id: "javascript", label: "JavaScript" },
  { id: "python", label: "Python" },
  { id: "java", label: "Java" },
  { id: "cpp", label: "C / C++" },
  { id: "shell", label: "Shell" },
];
const MODES: DiffMode[] = ["eol", "exact", "ws", "regex-line", "numeric-tol"];
const MODE_KEYS: Record<DiffMode, MessageKey> = {
  eol: "mode.eol", exact: "mode.exact", ws: "mode.ws", "regex-line": "mode.regex-line", "numeric-tol": "mode.numeric-tol",
};

interface Props {
  onBack: () => void;
  /** 首次草稿加载 settle（成功或失败）后通知进入过渡层。 */
  onContentReady?: () => void;
}

/** 自由模式：Shell 进入即启动常驻真实容器，运行/判题复用同一会话，退出销毁。 */
export function FreeMode({ onBack, onContentReady }: Props) {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const onContentReadyRef = useRef(onContentReady);
  onContentReadyRef.current = onContentReady;
  const [lang, setLang] = useState<Lang>("javascript");
  const [code, setCode] = useState("");
  const [stdin, setStdin] = useState("");
  const [cases, setCases] = useState<FreeTestCase[]>([]);
  const [result, setResult] = useState<JudgeResult | null>(null);
  const [lastRun, setLastRun] = useState<ExtendedRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<MessageKey | null>(null);
  const [diagnostics, setDiagnostics] = useState<{ line: number; message: string }[]>([]);
  const [loadedLang, setLoadedLang] = useState<Lang | null>(null);
  const [progress, setProgress] = useState<ContainerStartupProgressState | null>(null);
  const [runtimeState, setRuntimeState] = useState<RuntimePreparationState | null>(null);
  const [runtimeReady, setRuntimeReady] = useState(true);
  const [editorReady, setEditorReady] = useState(false);
  const [editorMounted, setEditorMounted] = useState(false);
  const [draftSettled, setDraftSettled] = useState(false);
  const [containerReady, setContainerReady] = useState(false);
  const shellSessionRef = useRef<AutomatedContainerSession | null>(null);
  const progressChannelRef = useRef<BroadcastChannel | null>(null);
  const sessionGeneration = useRef(0);

  const closeShellSession = useCallback(() => {
    sessionGeneration.current++;
    shellSessionRef.current?.close();
    shellSessionRef.current = null;
    progressChannelRef.current?.close();
    progressChannelRef.current = null;
    setContainerReady(false);
  }, []);

  const startShellContainer = useCallback(async () => {
    closeShellSession();
    const generation = sessionGeneration.current;
    const canTrackProgress = typeof BroadcastChannel !== "undefined";
    let resolveStarted: (() => void) | null = null;
    let rejectStarted: ((error: Error) => void) | null = null;
    let startedSettled = false;
    const started = new Promise<void>((resolve, reject) => {
      resolveStarted = () => { startedSettled = true; resolve(); };
      rejectStarted = (error) => { startedSettled = true; reject(error); };
    });
    started.catch(() => undefined);
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const clearStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = null;
    };
    const scheduleDownloadStall = () => {
      clearStallTimer();
      if (startedSettled) return;
      stallTimer = setTimeout(() => {
        rejectStarted?.(new Error(tRef.current("terminal.downloadTimeout")));
      }, 120_000);
    };

    if (canTrackProgress) {
      const channel = new BroadcastChannel("codequest-c2w-progress");
      channel.onmessage = (event: MessageEvent<ContainerStartupProgressState>) => {
        const next = event.data;
        if (!next || !["downloading", "starting", "error"].includes(next.phase)) return;
        if (generation !== sessionGeneration.current) return;
        if (next.requestId && next.requestId !== "shell-free") return;
        setProgress({
          ...next,
          loaded: Number.isFinite(next.loaded) ? next.loaded : 0,
          total: Number.isFinite(next.total) ? next.total : 0,
          message: next.message?.slice(0, 200),
        });
        if (next.phase === "downloading") scheduleDownloadStall();
        else if (next.phase === "starting") {
          clearStallTimer();
          resolveStarted?.();
        } else {
          clearStallTimer();
          rejectStarted?.(new Error(next.message || tRef.current("free.containerNotReady")));
        }
      };
      progressChannelRef.current = channel;
    }
    setProgress({ phase: "downloading", loaded: 0, total: 0 });
    if (canTrackProgress) scheduleDownloadStall();
    let session: AutomatedContainerSession | null = null;
    try {
      const { openAutomatedContainerSession } = await import("@codequest/runtime-shell/src/container-runtime");
      session = await openAutomatedContainerSession({}, { requestId: "shell-free" });
      if (generation !== sessionGeneration.current) { session.close(); return; }
      // 下载阶段不计算“无输出超时”；等运行时工件传输完成后再发送就绪探针。
      if (canTrackProgress) await started;
      if (generation !== sessionGeneration.current) { session.close(); return; }
      const ready = await session.run({
        lang: "shell",
        code: "printf '__CQ_SESSION_READY__\\n'",
        stdin: "",
        files: {},
        timeoutMs: canTrackProgress ? 30_000 : 180_000,
      });
      if (ready.exitCode !== 0 || !ready.stdout.includes("__CQ_SESSION_READY__")) {
        throw new Error(ready.stderr || tRef.current("free.containerNotReady"));
      }
      if (generation !== sessionGeneration.current) { session.close(); return; }
      clearStallTimer();
      shellSessionRef.current = session;
      setContainerReady(true);
      setProgress(null);
    } catch (error) {
      clearStallTimer();
      session?.close();
      if (generation !== sessionGeneration.current) return;
      setProgress({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }, [closeShellSession]);

  useEffect(() => {
    if (lang !== "shell") { closeShellSession(); return; }
    void startShellContainer();
    return closeShellSession;
  }, [lang, startShellContainer, closeShellSession]);

  useEffect(() => {
    if (lang === "shell") {
      setRuntimeState(null);
      setRuntimeReady(true);
      return;
    }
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
  }, [lang]);

  useEffect(() => {
    // 先让首帧和过渡层完成，再在主线程初始化 Monaco，避免“页面出来了但突然卡住”。
    const callback = () => setEditorReady(true);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(callback, { timeout: 1200 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(callback, 200);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadedLang(null);
    setDraftSettled(false);
    setCode(""); setStdin(""); setCases([]); setResult(null); setLastRun(null); setDiagnostics([]); setMessage(null);
    void freeform.get(lang).then(({ draft }) => {
      if (!alive) return;
      setCode(draft.code);
      setStdin(draft.stdin);
      const initialCases = draft.testcases.length ? draft.testcases : DEFAULT_FREE_TESTCASES;
      setCases(draft.updated_at ? initialCases : initialCases.map((test) => (
        isFactoryFreeSample(test) ? { ...test, name: tRef.current("free.sample") } : test
      )));
      setLoadedLang(lang);
    }).catch(() => { if (alive) setMessage("errors.network"); })
      .finally(() => { if (alive) setDraftSettled(true); });
    return () => { alive = false; };
  }, [lang]);

  // 遮罩只关心页面是否完整：草稿与 Monaco 实例都就绪后才移除；wasm 预取独立进行，不参与判定。
  useEffect(() => {
    if (!draftSettled || !editorMounted) return;
    onContentReadyRef.current?.();
  }, [draftSettled, editorMounted]);

  const selectLanguage = (next: Lang) => {
    if (next === lang) return;
    setLoadedLang(null);
    setRuntimeState(null);
    setRuntimeReady(next === "javascript" || next === "shell");
    setCode(""); setStdin(""); setCases([]); setResult(null); setLastRun(null); setDiagnostics([]); setMessage(null);
    setLang(next);
  };

  const save = async () => {
    setBusy(true);
    try {
      await freeform.save(lang, { code, stdin, testcases: cases });
      setMessage("free.draftSaved");
    } catch { setMessage("free.saveFailed"); }
    finally { setBusy(false); }
  };

  const runShellRequest = (script: string, caseStdin: string) => {
    const session = shellSessionRef.current;
    if (!session) throw new Error(tRef.current("free.containerNotReady"));
    return session.run({ lang: "shell", code: script, stdin: caseStdin, files: {}, timeoutMs: 14_000 });
  };

  const doRun = async () => {
    if (runtimeState?.phase === "error") setRuntimeState(null);
    setBusy(true); setMessage(null);
    try {
      const response = lang === "shell"
        ? await runShellRequest(code, stdin)
        : await runCode(lang, { lang, code, stdin, files: {}, timeoutMs: 15_000 });
      setLastRun(response);
      updateDiagnostics(response.stderr);
    } catch { setMessage("errors.runtime"); }
    finally { setBusy(false); }
  };

  const doSubmit = async () => {
    if (!cases.length) { setMessage("free.needCase"); return; }
    if (runtimeState?.phase === "error") setRuntimeState(null);
    setBusy(true); setMessage(null);
    try {
      const verdict = await judge(
        (caseStdin) => lang === "shell"
          ? runShellRequest(code, caseStdin)
          : runCode(lang, { lang, code, stdin: caseStdin, files: {}, timeoutMs: 15_000 }),
        buildFreeJudgeConfig(cases),
        20_000,
      );
      setResult(verdict);
      updateDiagnostics(verdict.firstFailure?.stderr ?? "");
      void freeform.save(lang, { code, stdin, testcases: cases }).catch(() => undefined);
    } catch { setMessage("errors.runtime"); }
    finally { setBusy(false); }
  };

  const updateDiagnostics = (stderr: string) => {
    if (!stderr || (lang !== "cpp" && lang !== "java")) { setDiagnostics([]); return; }
    const pattern = lang === "cpp" ? /main\.(?:cpp|c):(\d+):\d+:\s*(.*)/g : /[^\n:]+:(\d+):\s*(.+)/g;
    const markers = [...stderr.matchAll(pattern)]
      .map((m) => ({ line: Number(m[1]), message: String(m[2]).trim() }));
    setDiagnostics(markers.length ? markers : [{ line: 1, message: stderr.trim() }]);
  };

  const patchCase = (index: number, patch: Partial<FreeTestCase>) =>
    setCases((prev) => prev.map((test, i) => i === index ? { ...test, ...patch } : test));

  const disabled = busy || loadedLang !== lang || !runtimeReady || (lang === "shell" && !containerReady);
  const runtimeProgress: ContainerStartupProgressState | null = runtimeState && runtimeState.phase !== "ready"
    ? {
      phase: runtimeState.phase,
      loaded: runtimeState.loaded,
      total: runtimeState.total,
      message: runtimeState.message,
    }
    : null;
  return (
    <div className="page-container free-mode">
      <div className="page-toolbar">
        <button className="button button-ghost" onClick={onBack}><ArrowLeft size={15} />{t("stage.back")}</button>
        <span className="count-badge"><FlaskConical size={14} />{LANGS.find((item) => item.id === lang)?.label}</span>
      </div>
      <section className="compact-hero">
        <span className="eyebrow"><span className="status-dot" />{t("free.eyebrow")}</span>
        <h1>{t("free.title")}<span className="gradient-text">.</span></h1>
        <p>{t("free.subtitle")}</p>
      </section>
      <div className="workspace-card">
        <div className="workspace-toolbar">
          <div className="lang-tabs" role="tablist" aria-label={t("free.title")}>
            {LANGS.map((item) => (
              <button key={item.id} role="tab" aria-selected={item.id === lang} className={item.id === lang ? "active" : ""}
                disabled={busy} onClick={() => selectLanguage(item.id)}>{item.label}</button>
            ))}
          </div>
          <span className="workspace-language"><Code2 size={14} />{LANG_IDS[lang]}</span>
        </div>
        <div className="free-grid">
          <section className="editor-panel">
            <div className="panel-heading"><h2>{t("free.code")}</h2><span>.{LANG_IDS[lang]}</span></div>
            <div className="editor-wrap editor-wrap-large">
              {editorReady
                ? <LazyCodeEditor value={code} language={lang} onChange={setCode} diagnostics={diagnostics} onReady={() => setEditorMounted(true)} />
                : <div className="code-editor code-editor-loading" aria-hidden="true" />}
              {loadedLang !== lang && (
                <div className="editor-loading-veil" role="status">
                  <span className="loading-orbit" aria-hidden="true" />
                  <p>{t("free.draftLoading")}</p>
                </div>
              )}
            </div>
            <div className="controls">
              <button className="button button-secondary" onClick={() => void doRun()} disabled={disabled}><Play size={15} />{busy ? t("workbench.running") : t("workbench.run")}</button>
              <button className="button button-primary" onClick={() => void doSubmit()} disabled={disabled}>{t("workbench.submit")}<ArrowUpRight size={15} /></button>
              <button className="button button-ghost" onClick={() => void save()} disabled={busy || loadedLang !== lang}><Save size={15} />{t("free.saveDraft")}</button>
              {lang === "shell" && <button className="button button-ghost" onClick={() => void startShellContainer()} disabled={busy}><RotateCcw size={14} />{t("workbench.resetContainer")}</button>}
            </div>
            <label className="stdin-row">{t("free.stdin")}
              <textarea value={stdin} rows={3} spellCheck={false} onChange={(e) => setStdin(e.target.value)} />
            </label>
            {message && <p className={`workspace-message ${message === "free.draftSaved" ? "is-success" : "is-error"}`} role="status">{t(message)}</p>}
            <JudgePanel result={result} lastRun={lastRun} />
          </section>
          <section className="free-cases" aria-labelledby="free-cases-heading">
            <div className="panel-heading"><h2 id="free-cases-heading">{t("free.testcases")}</h2><span className="count-badge">{cases.length}</span></div>
            <div className="case-list">
              {cases.map((test, index) => (
                <div className="case-card" key={test.id}>
                  <div className="case-head">
                    <span className="case-number">{String(index + 1).padStart(2, "0")}</span>
                    <input className="field" value={test.name} onChange={(e) => patchCase(index, { name: e.target.value })} aria-label={t("free.caseName")} />
                    <button className="icon-button delete-case" onClick={() => setCases((prev) => prev.filter((_, i) => i !== index))} aria-label={`${t("common.delete")}: ${test.name}`} title={t("common.delete")}><Trash2 size={15} /></button>
                  </div>
                  <div className="case-fields">
                    <label>stdin<textarea rows={2} value={test.stdin} spellCheck={false}
                      onChange={(e) => patchCase(index, { stdin: e.target.value })} /></label>
                    <label>{t("free.expected")}<textarea rows={2} value={test.expected} spellCheck={false}
                      onChange={(e) => patchCase(index, { expected: e.target.value })} /></label>
                  </div>
                  <label>{t("free.compareMode")}
                    <select value={test.mode} onChange={(e) => patchCase(index, { mode: e.target.value as DiffMode })}>
                      {MODES.map((mode) => <option key={mode} value={mode}>{t(MODE_KEYS[mode])}</option>)}
                    </select>
                  </label>
                </div>
              ))}
            </div>
            {cases.length === 0 && <div className="empty-cases"><FlaskConical size={24} /><p>{t("free.needCase")}</p></div>}
            <button className="button button-outline add-case" onClick={() => setCases((prev) => [...prev, {
              id: `t${prev.length + 1}`, name: t("free.caseDefaultName", { number: prev.length + 1 }), stdin: "", expected: "", mode: "eol",
            }])}><Plus size={15} />{t("free.addCase")}</button>
          </section>
        </div>
      </div>
      {lang === "shell" && progress && <ContainerStartupProgress progress={progress} />}
      {lang !== "shell" && runtimeProgress && <ContainerStartupProgress kind="runtime" progress={runtimeProgress} />}
    </div>
  );
}
