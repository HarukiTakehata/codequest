import { ArrowLeft, Map as MapIcon } from "lucide-react";
import { useI18n } from "../i18n/I18nProvider";
import { LEARNER_PATHS } from "../router";
import { resolveMapId, spawnFor } from "./engine";
import { RpgjsPlayer } from "./player";
import type { RpgjsPlayerCourse } from "./types";

export interface RpgjsCourseInfo {
  id: string;
  title: string;
  summary?: string;
  version?: number | string;
}

export interface RpgjsCourseViewProps {
  course: RpgjsCourseInfo;
  model: RpgjsPlayerCourse;
  onBack?: () => void;
  onContentReady?: () => void;
  /** The iframe preview renders the same view but must not navigate the parent app. */
  preview?: boolean;
}

/**
 * The single learner-facing RPGJS course view. The editor iframe renders this
 * exact component, so there is no second preview UI to drift from the learner.
 */
export function RpgjsCourseView({ course, model, onBack, onContentReady, preview = false }: RpgjsCourseViewProps) {
  const { t } = useI18n();
  const mapId = resolveMapId(model, model.project.start.mapId);
  const map = model.maps[mapId];
  const spawn = spawnFor(model, mapId, model.project.start.spawn);
  if (!map) {
    return (
      <div className="page-container">
        <section className="empty-state" role="alert">
          <span className="state-icon"><MapIcon size={28} aria-hidden="true" /></span>
          <h1>{t("coursePreview.invalidTitle")}</h1>
          <p>{t("coursePreview.invalidDescription")}</p>
        </section>
      </div>
    );
  }
  return (
    <div className="page-container course-preview-page rpgjs-course-view" data-testid="rpgjs-course-view" data-preview={preview ? "true" : "false"}>
      <header className="page-hero course-preview-header">
        <div>
          <a className="back-link" href={LEARNER_PATHS.courses} onClick={(event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onBack?.();
            }
          }}><ArrowLeft size={16} />{t("stage.back")}</a>
          <span className="eyebrow">{t("coursePreview.interactive")}</span>
          <h1>{course.title}</h1>
          {course.summary && <p>{course.summary}</p>}
        </div>
      </header>

      <section className="panel course-preview-panel" aria-labelledby="course-map-title">
        <div className="course-preview-toolbar">
          <div><span className="section-kicker">{t("coursePreview.entryMap")}</span><h2 id="course-map-title">{map.name}</h2></div>
          <span className="preview-spawn-key"><i aria-hidden="true" />{t("coursePreview.spawn")} ({spawn.x}, {spawn.y})</span>
        </div>
        <RpgjsPlayer course={model} onReady={onContentReady} />
        <div className="course-preview-footer">
          <span>{map.width} × {map.height}</span>
          <span>{map.tileWidth} × {map.tileHeight} px</span>
          <span>{course.id}{course.version === undefined ? "" : ` · v${course.version}`}</span>
        </div>
      </section>
    </div>
  );
}
