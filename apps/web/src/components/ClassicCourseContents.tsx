import { ListTree, Lock, X } from "lucide-react";
import { CLASSIC_LANG_LABELS } from "../../../../src/lib/classic/languages";
import type { ClassicOutline } from "../api";
import { useI18n } from "../i18n/I18nProvider";

const LANG_LABEL: Record<string, string> = CLASSIC_LANG_LABELS;

interface Props {
  outline: ClassicOutline;
  levelId?: string;
  open: boolean;
  onClose: () => void;
  onLevelChange: (levelId: string) => void;
}

export function ClassicCourseContents({ outline, levelId, open, onClose, onLevelChange }: Props) {
  const { t } = useI18n();

  return (
    <aside
      id="classic-course-contents"
      className={`classic-sidebar${open ? " is-open" : ""}`}
      data-testid="classic-toc"
      data-tour="classic-levels"
      aria-label={t("classic.contents")}
    >
      <div className="classic-toc-heading">
        <div className="classic-toc-title">
          <ListTree size={18} aria-hidden="true" />
          <h2>{t("classic.contents")}</h2>
        </div>
        <button type="button" className="icon-button classic-toc-close" data-testid="classic-toc-close" aria-label={t("classic.closeContents")} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <nav className="classic-toc-nav" aria-label={t("classic.contents")}>
        {outline.chapters.map((chapter) => {
          const levels = chapter.levelIds.map((id) => outline.levels.find((level) => level.id === id)).filter((level) => level !== undefined);
          const completed = levels.filter((level) => level.status === "completed").length;
          return (
            <section key={chapter.id} className="classic-chapter" data-chapter-id={chapter.id}>
              <div className="classic-toc-chapter-heading">
                <h3>{chapter.title}</h3>
                <span>{t("classic.chapterProgress", { completed, total: levels.length })}</span>
              </div>
              {chapter.summary && <p className="muted">{chapter.summary}</p>}
              <progress className="classic-chapter-progress" max={levels.length} value={completed} aria-label={t("classic.chapterProgress", { completed, total: levels.length })} />
              <div className="classic-level-list">
                {levels.map((level) => {
                  const selected = level.id === levelId;
                  const locked = level.status === "locked";
                  return (
                    <button
                      key={level.id}
                      type="button"
                      data-testid={`classic-level-${level.id}`}
                      data-level-id={level.id}
                      data-status={level.status}
                      data-tour={level.id === levelId ? "classic-level-card" : undefined}
                      className={`classic-level-card${selected ? " is-selected" : ""}${locked ? " is-locked" : ""}`}
                      aria-current={selected ? "page" : undefined}
                      aria-disabled={locked || undefined}
                      onClick={() => onLevelChange(level.id)}
                    >
                      <span className="classic-level-top">
                        <span className="classic-level-title"><span className="classic-level-index" aria-hidden="true">{String(level.order).padStart(2, "0")}</span>{level.title}</span>
                        <span className={`classic-status classic-status-${level.status}`}>{t(level.status === "completed" ? "classic.status.completed" : level.status === "awaiting_outro" ? "classic.status.awaitingOutro" : level.status === "in_progress" ? "classic.status.inProgress" : "classic.status.locked")}</span>
                      </span>
                      <span className="classic-level-objective muted">{level.objective}</span>
                      <span className="classic-level-meta">
                        {level.lang && <span>{LANG_LABEL[level.lang] ?? level.lang}</span>}
                        {typeof level.estimatedMinutes === "number" && <span>{t("classic.estimatedMinutes", { minutes: level.estimatedMinutes })}</span>}
                        <span>{t("classic.points", { points: level.rewardPoints })}</span>
                        <span>{t("classic.attempts", { count: level.attemptCount })}</span>
                        {typeof level.bestScore === "number" && <span>{t("classic.bestScore", { score: level.bestScore })}</span>}
                      </span>
                      {locked && <span className="classic-lock-reason"><Lock size={14} aria-hidden="true" />{t(level.unlockReason === "condition" ? "classic.lockCondition" : "classic.lockPrevious")}</span>}
                      {outline.progress.currentLevelId === level.id && <span className="classic-current">{t("classic.current")}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </nav>
    </aside>
  );
}
