import { useEffect, useState, type ReactNode } from "react";
import { useEntryTransition } from "../entry-transition";
import { useI18n } from "../i18n/I18nProvider";

interface EntryTransitionProps {
  /** 目标界面标识，如 free、course:<id>；null 表示当前路由不需要过渡。 */
  surface: string | null;
  /** 是否处于已认证的目标路由。 */
  active: boolean;
  /** 目的页面数据是否已经 settle（成功或失败）。 */
  ready: boolean;
  /** 已本地化的「正在加载 …」，供屏幕阅读器播报。 */
  label: string;
  children: ReactNode;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * 进入自由模式/课程时的背景色遮罩与随机 tip。
 * 内容始终挂载在遮罩下方，过渡只负责视觉与最短停留时间。
 */
export function EntryTransition({ surface, active, ready, label, children }: EntryTransitionProps) {
  const { locale, t } = useI18n();
  const reducedMotion = usePrefersReducedMotion();
  const view = useEntryTransition({
    active: active && surface != null,
    ready,
    surface: surface ?? "",
    locale,
  });
  const overlay = surface != null && view.overlay;
  const percent = reducedMotion
    ? (view.phase === "completing" || view.phase === "leaving" || view.phase === "revealing" ? 100 : 92)
    : view.percent;

  return (
    <>
      <div
        className={`entry-content${view.phase === "revealing" ? " is-revealing" : ""}`}
        aria-busy={overlay || undefined}
      >
        {children}
      </div>
      {overlay && (
        <div className={`entry-veil is-${view.phase}`}>
          <div className="entry-card">
            <span className="entry-tip-label">{t("transition.tipLabel")}</span>
            <p className="entry-tip">{view.tipText}</p>
            <div className="entry-progress" aria-hidden="true">
              <span style={{ width: `${Math.round(percent)}%` }} />
            </div>
          </div>
          <span className="entry-sr-only" role="status" aria-live="polite">{label}</span>
        </div>
      )}
    </>
  );
}
