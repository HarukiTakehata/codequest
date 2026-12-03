import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Map as MapIcon, RefreshCw } from "lucide-react";
import { ApiError, api, type CourseInfo } from "../api";
import { CoursePreviewError, parseRpgjsCourse } from "../course-preview";
import { useI18n } from "../i18n";
import { localizeError } from "../i18n/errors";
import { LEARNER_PATHS } from "../router";
import { RpgjsCourseView } from "../rpgjs-player/course-view";
import type { RpgjsPlayerCourse } from "../rpgjs-player/types";

type LoadState =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; model: RpgjsPlayerCourse };

function PreviewError({ title, description, onBack, onRetry }: {
  title: string;
  description: string;
  onBack: () => void;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <section className="empty-state course-preview-error" role="alert" aria-labelledby="course-preview-error-title">
        <span className="state-icon"><MapIcon size={28} aria-hidden="true" /></span>
        <h1 id="course-preview-error-title">{title}</h1>
        <p>{description}</p>
        <div className="preview-error-actions">
          {onRetry && <button type="button" className="button button-outline" onClick={onRetry}><RefreshCw size={16} />{t("common.retry")}</button>}
          <a className="button button-primary" href={LEARNER_PATHS.courses} onClick={(event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onBack();
            }
          }}><ArrowLeft size={16} />{t("stage.back")}</a>
        </div>
      </section>
    </div>
  );
}

export function CoursePreview({ course, onBack, onContentReady }: { course: CourseInfo; onBack: () => void; onContentReady?: () => void }) {
  const { t } = useI18n();
  const onContentReadyRef = useRef(onContentReady);
  onContentReadyRef.current = onContentReady;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const result = await api.pack(course.id);
        const model = parseRpgjsCourse(result.pack);
        if (!cancelled) setState({ status: "ready", model });
      } catch (error) {
        if (!cancelled) setState({ status: "error", error });
      }
    })();
    return () => { cancelled = true; };
  }, [course.id, revision]);

  useEffect(() => {
    if (state.status !== "loading") onContentReadyRef.current?.();
  }, [state.status]);

  if (state.status === "loading") {
    return <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("coursePreview.loading")}</p></div>;
  }

  if (state.status === "error") {
    const error = state.error;
    const legacy = (error instanceof CoursePreviewError && error.code === "LEGACY_FORMAT_REMOVED") ||
      (error instanceof ApiError && error.code === "LEGACY_FORMAT_REMOVED");
    if (legacy) {
      return <PreviewError title={t("coursePreview.legacyTitle")} description={t("coursePreview.legacyDescription")} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError && (error.code === "MEDIA_MISSING" || error.code === "TILESET_IMAGE_MISSING")) {
      return <PreviewError title={t("coursePreview.missingMediaTitle")} description={t("coursePreview.missingMediaDescription", { path: error.path ?? "?" })} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError && error.code === "MEDIA_EXTERNAL_FORBIDDEN") {
      return <PreviewError title={t("coursePreview.invalidTitle")} description={t("coursePreview.externalMediaDescription", { path: error.path ?? "?" })} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError) {
      return <PreviewError title={t("coursePreview.invalidTitle")} description={t("coursePreview.invalidDescription")} onBack={onBack} />;
    }
    return <PreviewError title={t("coursePreview.loadTitle")} description={localizeError(error, t, "coursePreview.loadTitle")} onBack={onBack} onRetry={() => setRevision((value) => value + 1)} />;
  }

  return (
    <RpgjsCourseView
      course={{ id: course.id, title: course.title, summary: course.summary, version: course.version }}
      model={state.model}
      onBack={onBack}
    />
  );
}
