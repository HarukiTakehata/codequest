import { useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import { describeEditorError, editorApi, type CourseSummary } from "../api";
import { useEditorI18n } from "../i18n/editorStrings";

interface CourseBrowserProps {
  onLoad: (course: CourseSummary) => void;
  onClose: () => void;
}

export function CourseBrowser({ onLoad, onClose }: CourseBrowserProps) {
  const { tx } = useEditorI18n();
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    editorApi.courses({ signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setCourses(response.courses);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(describeEditorError(cause));
    });
    return () => controller.abort();
  }, []);

  return (
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !loadingId) onClose(); }}>
      <section className="wizard course-browser" role="dialog" aria-modal="true" aria-label={tx("cx.courses.title")} data-testid="course-browser">
        <div className="section-heading">
          <h2>{tx("cx.courses.title")}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.wizard.cancel")}>×</button>
        </div>
        {error && <p className="notice notice-error" role="alert"><AlertTriangle size={14} aria-hidden="true" />{error}</p>}
        {courses === null && !error && <p className="publish-step" role="status"><LoaderCircle className="spin" size={16} aria-hidden="true" />{tx("cx.courses.loading")}</p>}
        {courses?.length === 0 && <p>{tx("cx.courses.empty")}</p>}
        {courses && courses.length > 0 && <ul className="course-list">
          {courses.map((course) => <li key={course.id}>
            <button type="button" className="button button-outline" disabled={!course.canEdit || Boolean(loadingId)} onClick={() => {
              setLoadingId(course.id);
              onLoad(course);
            }} data-testid={`course-item-${course.id}`}>
              <strong>{course.title}</strong>
              <small>{course.id} · {course.version} · {course.status}</small>
            </button>
          </li>)}
        </ul>}
      </section>
    </div>
  );
}
