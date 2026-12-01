import { useEffect, useState } from "react";
import { AlertTriangle, BookOpen, FilePlus2, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import { describeEditorError, editorApi, type CourseSummary } from "../api";
import { useEditorI18n } from "../i18n/editorStrings";
import { listClassicDrafts, type ClassicDraftSummary } from "../storage/classic-draft";
import { listDraftSnapshots, type DraftSummary } from "../storage/draft";
import { DeleteCourseDialog } from "./DeleteCourseDialog";

export type CourseSelectorKind = "rpgjs" | "classic";
export type LocalDraftSummary = ClassicDraftSummary | DraftSummary;

interface CourseBrowserProps {
  mode: CourseSelectorKind;
  currentDraftId: string;
  onLoad: (course: CourseSummary) => Promise<void> | void;
  onLoadLocal: (draft: LocalDraftSummary) => Promise<void> | void;
  onDeleteLocal: (draft: LocalDraftSummary) => Promise<void> | void;
  onDeleteRemote: (course: CourseSummary) => Promise<void> | void;
  onNew: (kind: CourseSelectorKind) => void;
  onClose: () => void;
}

type PendingDelete = { kind: "local"; draft: LocalDraftSummary } | { kind: "remote"; course: CourseSummary };

function localTime(savedAt: string): string {
  const updated = new Date(savedAt);
  return Number.isNaN(updated.getTime()) ? "—" : updated.toLocaleString();
}

function remoteKind(course: CourseSummary): CourseSelectorKind {
  return course.kind === "classic" ? "classic" : "rpgjs";
}

export function CourseBrowser({ mode, currentDraftId, onLoad, onLoadLocal, onDeleteLocal, onDeleteRemote, onNew, onClose }: CourseBrowserProps) {
  const { tx } = useEditorI18n();
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [local, setLocal] = useState<LocalDraftSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function loadCourses() {
    setError(null);
    setCourses(null);
    const controller = new AbortController();
    editorApi.courses({ signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setCourses(response.courses);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(describeEditorError(cause));
    });
    return () => controller.abort();
  }

  useEffect(() => {
    const abort = loadCourses();
    let alive = true;
    Promise.all([listClassicDrafts(), listDraftSnapshots()]).then(([classic, rpgjs]) => {
      if (alive) setLocal([...classic, ...rpgjs].sort((a, b) => b.savedAt.localeCompare(a.savedAt)));
    }).catch(() => {
      if (alive) setLocal([]);
    });
    return () => { alive = false; abort(); };
  }, []);

  async function openLocal(draft: LocalDraftSummary) {
    if (loadingId) return;
    setLoadingId(draft.draftId);
    try { await onLoadLocal(draft); } finally { setLoadingId(null); }
  }

  async function openRemote(course: CourseSummary) {
    if (loadingId || !course.canEdit) return;
    setLoadingId(course.id);
    try { await onLoad(course); } finally { setLoadingId(null); }
  }

  async function deletePending() {
    if (!pendingDelete || deletingId) return;
    const target = pendingDelete;
    const id = target.kind === "local" ? target.draft.draftId : target.course.id;
    setDeletingId(id);
    setError(null);
    try {
      if (target.kind === "local") {
        await onDeleteLocal(target.draft);
        setLocal((current) => current?.filter((item) => item.draftId !== target.draft.draftId) ?? current);
      } else {
        await onDeleteRemote(target.course);
        setCourses((current) => current?.filter((course) => course.id !== target.course.id) ?? current);
      }
      setPendingDelete(null);
    } catch (cause) {
      setError(describeEditorError(cause));
    } finally {
      setDeletingId(null);
    }
  }

  const visibleCourses = courses?.filter((course) => course.canEdit) ?? [];
  const busy = Boolean(loadingId || deletingId);

  return (
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="wizard course-browser" role="dialog" aria-modal="true" aria-label={tx("cx.courses.selector")} data-testid="course-browser">
        <div className="section-heading">
          <h2>{tx("cx.courses.selector")}</h2>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label={tx("cx.wizard.cancel")} data-testid="course-selector-close">×</button>
        </div>
        <p className="publish-hint">{tx("cx.courses.intro")}</p>
        <div className="course-selector-actions">
          <button type="button" className="button button-primary button-small" onClick={() => onNew("classic")} data-testid="course-new-classic">
            <FilePlus2 size={14} aria-hidden="true" />{tx("cx.courses.newClassic")}
          </button>
          <button type="button" className="button button-outline button-small" onClick={() => onNew("rpgjs")} data-testid="course-new-rpgjs">
            <FilePlus2 size={14} aria-hidden="true" />{tx("cx.courses.newRpgjs")}
          </button>
          <button type="button" className="button button-ghost button-small" onClick={() => { loadCourses(); }} title={tx("cx.courses.reload")} aria-label={tx("cx.courses.reload")}>
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </div>
        {error && <p className="notice notice-error" role="alert"><AlertTriangle size={14} aria-hidden="true" />{error}</p>}

        <section className="course-selector-section" aria-labelledby="course-selector-local">
          <h3 id="course-selector-local">{tx("cx.courses.local")}</h3>
          {local === null && <p className="publish-step" role="status"><LoaderCircle className="spin" size={16} aria-hidden="true" />{tx("cx.courses.loadingLocal")}</p>}
          {local?.length === 0 && <p className="publish-hint">{tx("cx.courses.emptyLocal")}</p>}
          {local && local.length > 0 && <ul className="course-list">
            {local.map((draft) => {
              const current = draft.draftId === currentDraftId;
              return <li key={draft.draftId} className="course-list-item">
                <button type="button" className={`button button-outline course-open${current ? " is-current" : ""}`} disabled={busy} onClick={() => void openLocal(draft)} data-testid={`local-draft-${draft.draftId}`}>
                  <strong>
                    <BookOpen size={13} aria-hidden="true" />{draft.title}
                    <span className={`course-kind course-kind-${draft.kind}`}>{tx(draft.kind === "classic" ? "cx.courses.kind.classic" : "cx.courses.kind.rpgjs")}</span>
                    {current && <span className="course-current">{tx("cx.courses.current")}</span>}
                  </strong>
                  <small>{draft.draftId} · {tx(
                    draft.kind === "classic" ? "cx.courses.metaClassic" : "cx.courses.metaRpgjs",
                    draft.kind === "classic"
                      ? { levels: draft.levels, time: localTime(draft.savedAt) }
                      : { maps: draft.maps, time: localTime(draft.savedAt) },
                  )}</small>
                </button>
                <button
                  type="button" className="icon-button course-delete" disabled={busy}
                  onClick={() => setPendingDelete({ kind: "local", draft })}
                  aria-label={tx("cx.courses.delete")} title={tx("cx.courses.delete")}
                  data-testid={`local-draft-delete-${draft.draftId}`}
                >
                  {deletingId === draft.draftId
                    ? <LoaderCircle className="spin" size={14} aria-hidden="true" />
                    : <Trash2 size={14} aria-hidden="true" />}
                </button>
              </li>;
            })}
          </ul>}
        </section>

        <section className="course-selector-section" aria-labelledby="course-selector-remote">
          <h3 id="course-selector-remote">{tx("cx.courses.published")}</h3>
          {courses === null && !error && <p className="publish-step" role="status"><LoaderCircle className="spin" size={16} aria-hidden="true" />{tx("cx.courses.loading")}</p>}
          {courses && visibleCourses.length === 0 && <p className="publish-hint">{tx("cx.courses.empty")}</p>}
          {visibleCourses.length > 0 && <ul className="course-list">
            {visibleCourses.map((course) => {
              const kind = remoteKind(course);
              return <li key={course.id} className="course-list-item">
                <button type="button" className={`button button-outline course-open${mode === kind ? "" : " is-other-mode"}`} disabled={busy} onClick={() => void openRemote(course)} data-testid={`course-item-${course.id}`}>
                  <strong>
                    {course.title}
                    <span className={`course-kind course-kind-${kind}`}>{tx(kind === "classic" ? "cx.courses.kind.classic" : "cx.courses.kind.rpgjs")}</span>
                    <span className={`course-status course-status-${course.status}`}>{tx(course.status === "published" ? "cx.courses.status.published" : "cx.courses.status.draft")}</span>
                  </strong>
                  <small>{course.id} · {tx("cx.courses.version", { version: course.version })} · {new Date(course.updatedAt).toLocaleString()}</small>
                </button>
                <button
                  type="button" className="icon-button course-delete" disabled={busy}
                  onClick={() => setPendingDelete({ kind: "remote", course })}
                  aria-label={tx("cx.courses.deletePublished")} title={tx("cx.courses.deletePublished")}
                  data-testid={`course-delete-${course.id}`}
                >
                  {deletingId === course.id
                    ? <LoaderCircle className="spin" size={14} aria-hidden="true" />
                    : <Trash2 size={14} aria-hidden="true" />}
                </button>
              </li>;
            })}
          </ul>}
          <p className="publish-hint">{tx("cx.courses.publishedHint")}</p>
        </section>
        {pendingDelete && <DeleteCourseDialog
          heading={tx(pendingDelete.kind === "local" ? "cx.courses.deleteTitle" : "cx.courses.deletePublishedTitle")}
          message={tx(pendingDelete.kind === "local" ? "cx.courses.deleteIntro" : "cx.courses.deletePublishedIntro", {
            title: pendingDelete.kind === "local" ? pendingDelete.draft.title : pendingDelete.course.title,
          })}
          confirmLabel={tx("cx.courses.deleteConfirm")}
          onCancel={() => { if (!deletingId) setPendingDelete(null); }}
          onConfirm={() => void deletePending()}
        />}
      </section>
    </div>
  );
}
