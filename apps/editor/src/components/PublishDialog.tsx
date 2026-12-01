import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, LoaderCircle } from "lucide-react";
import {
  describeEditorError, editorApi, formatBytes, normalizeValidation,
  type BuildResponse, type CourseSummary, type EditorApiError, type ValidationStats,
} from "../api";
import { useEditorI18n } from "../i18n/editorStrings";
import type { EditorBundle } from "../model/types";
import { SectionHelp } from "./SectionHelp";

export type PublishPhase =
  | "idle" | "courses" | "validating" | "validated" | "building" | "built"
  | "publishing" | "published" | "error";

interface PublishDialogProps {
  bundle: EditorBundle;
  onClose: () => void;
  onIssues: (issues: import("../api").ValidationResponse["issues"]) => void;
  onPublished: (version: string, publishedAt: string) => void;
}

interface PublishState {
  phase: PublishPhase;
  courses: CourseSummary[];
  courseId: string;
  version: string;
  replaceDraft: boolean;
  stats: ValidationStats | null;
  build: BuildResponse | null;
  error: { code: string; message: string; retryable: boolean } | null;
  result: { version: string; publishedAt: string; artifactSha256: string } | null;
}

const initialState: PublishState = {
  phase: "idle", courses: [], courseId: "", version: "", replaceDraft: false,
  stats: null, build: null, error: null, result: null,
};

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;
const RETRYABLE = new Set([
  "NETWORK_ERROR", "TIMEOUT", "ABORTED", "INTERNAL_ERROR", "RATE_LIMITED", "STORAGE_UNAVAILABLE",
  "COURSE_CONTENT_UNAVAILABLE", "INVALID_REQUEST", "EDITOR_UNAUTHORIZED", "EDITOR_FORBIDDEN",
]);

function errorInfo(error: unknown): PublishState["error"] {
  const code = error && typeof error === "object" && "code" in error ? String((error as EditorApiError).code) : "INTERNAL_ERROR";
  return {
    code,
    message: describeEditorError(error),
    retryable: RETRYABLE.has(code) || code === "VALIDATION_FAILED",
  };
}

export function PublishDialog({ bundle, onClose, onIssues, onPublished }: PublishDialogProps) {
  const { tx } = useEditorI18n();
  const [state, setState] = useState<PublishState>(() => ({
    ...initialState, version: bundle.project.version,
  }));
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function run(phase: PublishPhase, action: (signal: AbortSignal) => Promise<Partial<PublishState>>) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setState((prev) => ({ ...prev, phase, error: null }));
    action(next.signal).then((patch) => {
      if (next.signal.aborted) return;
      setState((prev) => ({ ...prev, ...patch }));
    }).catch((error) => {
      if (next.signal.aborted) return;
      setState((prev) => ({ ...prev, phase: "error", error: errorInfo(error) }));
    });
  }

  function start() {
    run("validating", async (signal) => {
      const [validation, courses] = await Promise.all([
        editorApi.validate(bundle, { signal }),
        editorApi.courses({ signal }),
      ]);
      const normalized = normalizeValidation(validation);
      onIssues(normalized.issues);
      return {
        phase: "validated", stats: normalized.stats,
        courses: courses.courses.filter((course) => course.kind !== "classic"),
        courseId: courses.courses.find((course) => course.kind !== "classic" && course.id === bundle.project.id)?.id
          ?? courses.courses.find((course) => course.kind !== "classic")?.id ?? "",
      };
    });
  }

  function build() {
    run("building", async (signal) => {
      const response = await editorApi.build(bundle, { signal });
      onIssues(response.warnings);
      return { phase: "built", build: response };
    });
  }

  function publish(event: FormEvent) {
    event.preventDefault();
    const { courseId, version, replaceDraft, build: artifact } = state;
    if (!courseId || !VERSION_PATTERN.test(version) || !artifact) return;
    run("publishing", async (signal) => {
      const response = await editorApi.publish({
        courseId, version, files: bundle, options: { replaceDraft },
      }, { signal });
      return {
        phase: "published", result: {
          version: response.version, publishedAt: response.publishedAt, artifactSha256: response.artifactSha256,
        },
      };
    });
  }

  const busy = ["validating", "building", "publishing"].includes(state.phase);
  const canBuild = state.phase === "validated" && Boolean(state.stats?.errors === 0);
  const files = state.build ? Object.keys(state.build.generatedFiles).length : 0;
  const bytes = state.build
    ? Object.values(state.build.generatedFiles).reduce((total, text) => total + new TextEncoder().encode(text).length, 0)
      + state.build.mediaPlan.reduce((total, media) => total + media.size, 0)
    : 0;

  return (
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="wizard publish-dialog" role="dialog" aria-modal="true" aria-label={tx("cx.publish.title")} data-testid="publish-dialog">
        <div className="section-heading">
          <h2>{tx("cx.publish.title")}</h2>
          <SectionHelp anchor="editor-publish" section={tx("cx.publish.title")} />
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label={tx("cx.wizard.cancel")} data-testid="publish-close">×</button>
        </div>

        {state.phase === "idle" && <div className="publish-step">
          <p>{tx("cx.publish.intro")}</p>
          <button type="button" className="button button-primary" onClick={start} data-testid="publish-start">{tx("cx.publish.preflight")}</button>
        </div>}

        {busy && <div className="publish-step" role="status" aria-live="polite">
          <LoaderCircle className="spin" size={18} aria-hidden="true" />
          <span>{tx(state.phase === "validating" ? "cx.publish.validating" : state.phase === "building" ? "cx.publish.building" : "cx.publish.publishing")}</span>
        </div>}

        {state.phase === "validated" && <div className="publish-step">
          <h3>{tx("cx.publish.preflightResult")}</h3>
          <p data-testid="publish-stats">
            {tx("cx.publish.stats", { errors: state.stats?.errors ?? 0, warnings: state.stats?.warnings ?? 0, files: state.stats?.files ?? 0, blocks: state.stats?.blocks ?? 0 })}
          </p>
          {!canBuild
            ? <p className="notice notice-error">{tx("cx.publish.hasErrors")} <button type="button" className="button button-small" onClick={() => { onIssues([]); onClose(); }}>{tx("cx.publish.viewIssues")}</button></p>
            : <button type="button" className="button button-primary" onClick={build} data-testid="publish-build">{tx("cx.publish.build")}</button>}
          {state.courses.length === 0 && <p className="notice notice-error">{tx("cx.publish.noCourses")}</p>}
        </div>}

        {state.phase === "built" && <form className="publish-step" onSubmit={publish}>
          <h3>{tx("cx.publish.buildResult")}</h3>
          <p data-testid="publish-build-summary">
            {tx("cx.publish.buildSummary", { files, media: state.build?.mediaPlan.length ?? 0, bytes: formatBytes(bytes), warnings: state.build?.warnings.length ?? 0 })}
          </p>
          {(state.build?.warnings.length ?? 0) > 0 && <p className="notice notice-error">{state.build?.warnings.map((issue) => issue.message).join("；")}</p>}
          <label className="publish-field">
            <span>{tx("cx.publish.course")}</span>
            <select className="field" value={state.courseId} onChange={(event) => setState((prev) => ({ ...prev, courseId: event.target.value }))} data-testid="publish-course" required>
              <option value="">—</option>
              {state.courses.map((course) => <option key={course.id} value={course.id}>{course.title} · {course.id}</option>)}
            </select>
          </label>
          <label className="publish-field">
            <span>{tx("cx.publish.version")}</span>
            <input className="field" value={state.version} onChange={(event) => setState((prev) => ({ ...prev, version: event.target.value }))} data-testid="publish-version" pattern={VERSION_PATTERN.source} required />
          </label>
          <label className="publish-check">
            <input type="checkbox" checked={state.replaceDraft} onChange={(event) => setState((prev) => ({ ...prev, replaceDraft: event.target.checked }))} data-testid="publish-replace-draft" />
            {tx("cx.publish.replaceDraft")}
          </label>
          <p className="publish-hint">{tx("cx.publish.draftHint")}</p>
          <button type="submit" className="button button-primary" disabled={!state.courseId || !VERSION_PATTERN.test(state.version)} data-testid="publish-confirm">{tx("cx.publish.confirm")}</button>
        </form>}

        {state.phase === "published" && state.result && <div className="publish-step" data-testid="publish-success">
          <CheckCircle2 className="publish-success-icon" size={26} aria-hidden="true" />
          <h3>{tx("cx.publish.success")}</h3>
          <p>{tx("cx.publish.version")}: {state.result.version}</p>
          <p>{tx("cx.publish.publishedAt")}: {new Date(state.result.publishedAt).toLocaleString()}</p>
          <p>{tx("cx.publish.sha")}: <code>{state.result.artifactSha256}</code></p>
          <button type="button" className="button button-primary" onClick={() => { onPublished(state.result!.version, state.result!.publishedAt); onClose(); }}>{tx("cx.wizard.create")}</button>
        </div>}

        {state.phase === "error" && state.error && <div className="publish-step" role="alert" data-testid="publish-error">
          <AlertTriangle className="issue-icon" size={20} aria-hidden="true" />
          <p>{state.error.message}</p>
          <small>{state.error.code}</small>
          <div className="publish-actions">
            {state.error.retryable && <button type="button" className="button button-primary" onClick={() => {
              if (state.phase === "error" && state.build && state.stats?.errors === 0 && state.courseId && VERSION_PATTERN.test(state.version)) publish(new Event("submit") as unknown as FormEvent);
              else start();
            }} data-testid="publish-retry">{tx("cx.publish.retry")}</button>}
            <button type="button" className="button button-outline" onClick={() => { setState((prev) => ({ ...initialState, version: prev.version })); }}>{tx("cx.publish.restart")}</button>
          </div>
        </div>}
      </section>
    </div>
  );
}
