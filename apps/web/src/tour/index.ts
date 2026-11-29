import { driver, type DriveStep, type Driver } from "driver.js";

export type TourName = "classic";
export interface TourStep { element: string; title: string; description: string }
const TOUR_KEY = "codequest-tour-classic-v1";

export function hasSeenTour(_name: TourName): boolean {
  try { return localStorage.getItem(TOUR_KEY) === "1"; } catch { return false; }
}
export function markTourSeen(_name: TourName): void {
  try { localStorage.setItem(TOUR_KEY, "1"); } catch {}
}
export function shouldAutoStartTour(_name: TourName): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(max-width: 600px)").matches) return false;
  if (hasSeenTour(_name)) return false;
  return true;
}

export function getClassicTourSteps(t: (key: any, vars?: any) => string): TourStep[] {
  const steps: TourStep[] = [];
  if (document.querySelector('[data-tour="classic-levels"]')) steps.push({ element: '[data-tour="classic-levels"]', title: t("tour.classic.levels.title"), description: t("tour.classic.levels.body") });
  if (document.querySelector('[data-tour="classic-level-card"]')) steps.push({ element: '[data-tour="classic-level-card"]', title: t("tour.classic.status.title"), description: t("tour.classic.status.body") });
  if (document.querySelector('[data-tour="classic-dialogue"]')) steps.push({ element: '[data-tour="classic-dialogue"]', title: t("tour.classic.dialogue.title"), description: t("tour.classic.dialogue.body") });
  if (document.querySelector('[data-tour="classic-judge"]')) steps.push({ element: '[data-tour="classic-judge"]', title: t("tour.classic.judge.title"), description: t("tour.classic.judge.body") });
  return steps;
}

export function createTour(name: TourName, t: (key: any, vars?: any) => string, steps: TourStep[], opts?: { markSeen?: boolean }): Driver {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const markSeen = opts?.markSeen !== false;
  const driveSteps: DriveStep[] = steps.map((s) => ({ element: s.element, popover: { title: s.title, description: s.description, side: "bottom", align: "start" } }));
  const d = driver({
    showProgress: true,
    animate: !reduced,
    smoothScroll: !reduced,
    allowClose: true,
    overlayOpacity: 0.45,
    stagePadding: 6,
    stageRadius: 10,
    nextBtnText: t("tour.next"),
    prevBtnText: t("tour.prev"),
    doneBtnText: t("tour.done"),
    steps: driveSteps,
    onPopoverRender: (popover) => {
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "driver-popover-btn driver-tour-skip";
      skip.textContent = t("tour.skip");
      skip.dataset.testid = "tour-skip";
      skip.onclick = () => { if (markSeen) markTourSeen(name); d.destroy(); };
      const noShow = document.createElement("button");
      noShow.type = "button";
      noShow.className = "driver-popover-btn driver-tour-noshow";
      noShow.textContent = t("tour.noShowAgain");
      noShow.dataset.testid = "tour-noshow";
      noShow.onclick = () => { markTourSeen(name); d.destroy(); };
      popover.footerButtons.prepend(noShow);
      popover.footerButtons.prepend(skip);
    },
    onDestroyed: () => { if (markSeen) markTourSeen(name); },
  });
  return d;
}