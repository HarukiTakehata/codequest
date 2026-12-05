import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@codequest/i18n";
import { describeEditorError, editorApi, type CourseSummary } from "./api";
import { CourseBrowser, type LocalDraftSummary } from "./components/CourseBrowser";
import { DeleteCourseDialog } from "./components/DeleteCourseDialog";
import { StatusBar, type ClassicLogEntry } from "./components/StatusBar";
import { TopBar } from "./components/TopBar";
import { ClassicEditor } from "./components/classic/ClassicEditor";
import { ClassicPublishDialog } from "./components/classic/ClassicPublishDialog";
import {
  createStarterClassic, type ClassicDocument, type ClassicIssue, type ClassicSaveState, type ClassicUi,
} from "./classic/model";
import { CLASSIC_MANIFEST_SCHEMA, classicDocumentFromFiles, parseClassicImport, serializeClassic } from "./classic/serialize";
import { validateClassicDocument } from "./classic/validate";
import {
  classicDraftIdFor, clearClassicDraft, listClassicDrafts, loadClassicDraft, loadClassicDraftById, saveClassicDraft,
} from "./storage/classic-draft";
import { useEditorI18n, type EditorKey } from "./i18n/editorStrings";

interface Notice {
  kind: "error" | "success" | "info";
  key: EditorKey | Parameters<ReturnType<typeof useI18n>["t"]>[0];
  params?: Record<string, string | number>;
}

const AUTOSAVE_DELAY = 800;

function emptyUi(): ClassicUi {
  return { tab: "course", levelId: null, dialogueId: null, nodeId: null };
}

export default function App() {
  const { t } = useI18n();
  const { tx } = useEditorI18n();
  const initial = useMemo(() => loadClassicDraft(), []);
  const [doc, setDoc] = useState<ClassicDocument>(() => initial?.document ?? createStarterClassic());
  const [ui, setUi] = useState<ClassicUi>(() => initial?.ui ?? emptyUi());
  const [draftId, setDraftId] = useState(() => initial?.draftId ?? classicDraftIdFor("classic-course"));
  const [saveState, setSaveState] = useState<ClassicSaveState>(() => (initial ? "saved" : "unsaved"));
  const [publishOpen, setPublishOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [logCollapsed, setLogCollapsed] = useState(false);
  const [log, setLog] = useState<ClassicLogEntry[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);

  const latest = useRef({ doc, ui, draftId });
  latest.current = { doc, ui, draftId };
  const logSeq = useRef(0);

  const showNotice = useCallback((kind: Notice["kind"], key: Notice["key"], params?: Record<string, string | number>) => {
    setNotice({ kind, key, params });
  }, []);
  const pushLog = useCallback((text: string, kind: ClassicLogEntry["kind"] = "info") => {
    const id = (logSeq.current += 1);
    setLog((current) => [...current, { id, text, kind }].slice(-50));
  }, []);

  useEffect(() => {
    const updateTitle = () => { document.title = t("editor.app.title"); };
    updateTitle();
    // The shared provider also writes document.title in a parent effect; refresh after it.
    const frame = window.requestAnimationFrame(updateTitle);
    return () => window.cancelAnimationFrame(frame);
  }, [t]);

  useEffect(() => {
    if (saveState !== "unsaved") return;
    const timer = window.setTimeout(() => {
      setSaveState(saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId) ? "saved" : "failed");
    }, AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [doc, ui, draftId, saveState]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (saveState !== "unsaved") return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saveState]);

  const saveNow = useCallback(() => {
    const ok = saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId);
    setSaveState(ok ? "saved" : "failed");
    return ok;
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveNow();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [saveNow]);

  const issues = useMemo(() => validateClassicDocument(doc), [doc]);
  const summary = useMemo(() => ({
    errors: issues.filter((issue) => issue.severity === "error").length,
    warnings: issues.filter((issue) => issue.severity === "warning").length,
    infos: issues.filter((issue) => issue.severity === "info").length,
  }), [issues]);

  function updateDoc(next: ClassicDocument) {
    setDoc(next);
    setSaveState("unsaved");
  }

  function updateUi(patch: Partial<ClassicUi>) {
    setUi((current) => ({ ...current, ...patch }));
    setSaveState("unsaved");
  }

  function openStarterClassic(persist = true) {
    const id = `classic-${Date.now().toString(36)}`;
    const next = createStarterClassic({ id, title: tx("cx.courses.newClassicTitle") });
    setDraftId(classicDraftIdFor(id));
    setDoc(next);
    setUi({ ...emptyUi(), levelId: next.course.levelOrder[0] ?? null, dialogueId: Object.keys(next.dialogues)[0] ?? null });
    setSaveState(persist ? "unsaved" : "saved");
  }

  function newClassicCourse() {
    // Flush before switching so a debounced edit in the previous course is never lost.
    saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId);
    openStarterClassic();
    setCoursesOpen(false);
    showNotice("success", "cx.notice.classicCourseCreated");
    pushLog(tx("cx.notice.classicCourseCreated"), "success");
  }

  function openNextLocalDraft() {
    const next = listClassicDrafts()[0];
    const record = next ? loadClassicDraftById(next.draftId) : null;
    if (record) {
      setDraftId(record.draftId);
      setDoc(record.document);
      setUi(record.ui);
      setSaveState("saved");
    } else {
      openStarterClassic(false);
    }
  }

  async function deleteLocalDraft(draft: LocalDraftSummary) {
    const active = draft.draftId === latest.current.draftId;
    clearClassicDraft(draft.draftId);
    if (active) {
      setCoursesOpen(false);
      // The replacement is deliberately not persisted until the teacher edits it, so the
      // deleted course cannot appear to come back on its own.
      openNextLocalDraft();
    }
    showNotice("success", "cx.notice.localDraftDeleted", { title: draft.title });
  }

  async function deleteCourse(course: CourseSummary) {
    try {
      await editorApi.deleteCourse(course.id);
    } catch (error) {
      showNotice("error", "cx.notice.courseLoadFailed", { message: describeEditorError(error) });
      return;
    }
    const active = latest.current.draftId === classicDraftIdFor(course.id);
    // The published course and its editor draft share the same identity.
    clearClassicDraft(classicDraftIdFor(course.id));
    if (active) {
      setCoursesOpen(false);
      openNextLocalDraft();
    }
    showNotice("success", "cx.notice.courseDeleted", { title: course.title });
  }

  async function loadCourse(course: CourseSummary) {
    saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId);
    try {
      const detail = await editorApi.course(course.id);
      const kind = course.kind ?? (detail.contentFiles["classic/course.json"] ? "classic" : "rpgjs");
      if (kind !== "classic") {
        showNotice("error", "cx.notice.onlyClassic");
        return;
      }
      const document = classicDocumentFromFiles(detail.contentFiles);
      setDraftId(classicDraftIdFor(course.id));
      setDoc(document);
      setUi({
        ...emptyUi(),
        levelId: document.course.levelOrder[0] ?? null,
        dialogueId: Object.keys(document.dialogues)[0] ?? null,
      });
      setSaveState("unsaved");
      setCoursesOpen(false);
      showNotice("success", "cx.notice.classicCourseLoaded", { title: document.course.title });
    } catch (error) {
      showNotice("error", "cx.notice.courseLoadFailed", { message: describeEditorError(error) });
    }
  }

  async function loadLocalDraft(draft: LocalDraftSummary) {
    saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId);
    const record = loadClassicDraftById(draft.draftId);
    if (!record) {
      showNotice("error", "cx.notice.localDraftLoadFailed", { message: tx("cx.notice.draftMissing") });
      return;
    }
    setDraftId(record.draftId);
    setDoc(record.document);
    setUi(record.ui);
    setSaveState("saved");
    setCoursesOpen(false);
    showNotice("success", "cx.notice.localDraftLoaded", { title: record.document.course.title });
  }

  async function importClassic(file: File) {
    if (file.size > 8 * 1024 * 1024) { showNotice("error", "editor.error.fileTooLarge"); return; }
    try {
      const next = parseClassicImport(file.name, await file.text(), doc);
      updateDoc(next);
      setUi({ ...emptyUi(), tab: "course", levelId: next.course.levelOrder[0] ?? null, dialogueId: Object.keys(next.dialogues)[0] ?? null });
      showNotice("success", "cx.classic.notice.imported");
      pushLog(`${tx("cx.classic.notice.imported")}: ${file.name}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showNotice("error", "cx.classic.notice.importError", { message });
      pushLog(tx("cx.classic.notice.importError", { message }), "error");
    }
  }

  function exportClassic() {
    try {
      const manifest = {
        schema: CLASSIC_MANIFEST_SCHEMA,
        files: serializeClassic(doc),
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${doc.course.slug || "classic-course"}.classic.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showNotice("success", "cx.classic.notice.exported");
    } catch (error) {
      pushLog(error instanceof Error ? error.message : String(error), "error");
    }
  }

  function validate() {
    setIssuesOpen(true);
    pushLog(summary.errors
      ? tx("cx.classic.notice.invalid", { count: summary.errors })
      : tx("cx.classic.notice.valid", {
        levels: doc.course.levelOrder.length,
        dialogues: Object.keys(doc.dialogues).length,
        nodes: Object.values(doc.dialogues).reduce((total, item) => total + item.nodes.length, 0),
      }), summary.errors ? "error" : "success");
  }

  function jumpToIssue(issue: ClassicIssue) {
    const file = issue.path.split(" → ")[0] ?? "";
    const levelId = /^classic\/levels\/([a-z0-9_-]+)\.json$/.exec(file)?.[1];
    const dialogueId = /^classic\/dialogues\/([a-z0-9_-]+)\.json$/.exec(file)?.[1];
    if (levelId) updateUi({ tab: "levels", levelId, nodeId: null });
    else if (dialogueId) updateUi({ tab: "dialogues", dialogueId, nodeId: null });
    else updateUi({ tab: "course", nodeId: null });
  }

  function resetCourse() {
    const reset = createStarterClassic({
      id: doc.course.id, slug: doc.course.slug, title: doc.course.title,
    });
    updateDoc(reset);
    setUi({ ...emptyUi(), tab: "course", levelId: reset.course.levelOrder[0] ?? null, dialogueId: Object.keys(reset.dialogues)[0] ?? null });
    pushLog(tx("cx.top.reset"));
  }

  function retrySave() {
    setSaveState(saveClassicDraft(latest.current.doc, latest.current.ui, latest.current.draftId) ? "saved" : "failed");
  }

  return (
    <div className="editor-app is-classic">
      <a className="skip-link" href="#editor-main">{t("editor.skipToContent")}</a>
      <TopBar
        title={doc.course.title}
        saveState={saveState}
        errors={summary.errors}
        warnings={summary.warnings}
        onValidate={validate}
        onCourses={() => setCoursesOpen(true)}
        onPublish={() => setPublishOpen(true)}
        onNewCourse={newClassicCourse}
        onReset={() => setResetOpen(true)}
        onRetrySave={retrySave}
        onImport={(file) => void importClassic(file)}
        onExport={exportClassic}
      />
      {notice && <div className={`notice notice-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
        <span>{tx(notice.key, notice.params)}</span>
        <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label={t("editor.actions.close")}>×</button>
      </div>}
      <main id="editor-main" className="classic-main">
        <ClassicEditor doc={doc} ui={ui} onDoc={updateDoc} onUi={updateUi} />
      </main>
      <StatusBar
        summary={summary}
        issues={issues}
        log={log}
        issuesOpen={issuesOpen}
        collapsed={logCollapsed}
        onToggleIssues={() => setIssuesOpen((open) => !open)}
        onToggleCollapsed={() => setLogCollapsed((collapsed) => !collapsed)}
        onIssue={jumpToIssue}
      />
      {coursesOpen && <CourseBrowser
        currentDraftId={draftId}
        onClose={() => setCoursesOpen(false)}
        onLoad={(course) => loadCourse(course)}
        onLoadLocal={(draft) => loadLocalDraft(draft)}
        onDeleteLocal={(draft) => deleteLocalDraft(draft)}
        onDeleteRemote={(course) => deleteCourse(course)}
        onNew={newClassicCourse}
      />}
      {resetOpen && <DeleteCourseDialog
        heading={tx("cx.top.resetTitle")}
        message={tx("cx.top.resetMessage")}
        confirmLabel={tx("cx.top.reset")}
        testId="reset-course-dialog"
        confirmTestId="reset-course-confirm"
        onCancel={() => setResetOpen(false)}
        onConfirm={() => { setResetOpen(false); resetCourse(); }}
      />}
      {publishOpen && <ClassicPublishDialog
        doc={doc}
        errors={summary.errors}
        onClose={() => setPublishOpen(false)}
      />}
    </div>
  );
}
