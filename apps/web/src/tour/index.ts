import { driver, type DriveStep, type Driver } from "driver.js";
import type { ClassicDialogue } from "../api";

export type TourName = "classic";
export interface TourStep { element: string; title: string; description: string }
const TOUR_KEY = "codequest-tour-classic-v1";
const GUIDE_SELECTORS: Record<NonNullable<ClassicDialogue["nodes"][number]["guide"]>["target"], string> = {
  levels: '[data-tour="classic-levels"]',
  level: '[data-tour="classic-level-card"]',
  dialogue: '[data-tour="classic-dialogue"]',
  judge: '[data-tour="classic-judge"]',
};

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

export function getClassicGuideStep(
  node: ClassicDialogue["nodes"][number] | undefined,
  t: (key: any, vars?: any) => string,
): TourStep | null {
  if (!node || node.type !== "line" || !node.guide) return null;
  const element = GUIDE_SELECTORS[node.guide.target];
  if (!document.querySelector(element)) return null;
  return {
    element,
    title: node.guide.title?.trim() || t("classic.dialogue"),
    description: node.text ?? "",
  };
}

export function getClassicTourSteps(dialogue: ClassicDialogue | undefined, t: (key: any, vars?: any) => string): TourStep[] {
  if (!dialogue) return [];
  const steps: TourStep[] = [];
  for (const node of dialogue.nodes) {
    const step = getClassicGuideStep(node, t);
    if (step) steps.push(step);
  }
  return steps;
}

export function createTour(
  name: TourName,
  t: (key: any, vars?: any) => string,
  steps: TourStep[],
  opts?: { markSeen?: boolean; onDestroyed?: () => void },
): Driver {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const markSeen = opts?.markSeen !== false;
  const driveSteps: DriveStep[] = steps.map((s) => ({ element: s.element, popover: { title: s.title, description: s.description, side: "bottom", align: "start", popoverClass: "codequest-tour-popover" } }));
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
      const noShow = document.createElement("button");
      noShow.type = "button";
      noShow.className = "driver-popover-btn driver-tour-noshow";
      noShow.textContent = t("tour.noShowAgain");
      noShow.dataset.testid = "tour-noshow";
      noShow.onclick = () => { markTourSeen(name); d.destroy(); };
      if (markSeen) popover.footerButtons.insertBefore(noShow, popover.footerButtons.firstChild);
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "driver-popover-btn driver-tour-skip";
      skip.textContent = t("tour.skip");
      skip.dataset.testid = "tour-skip";
      skip.onclick = () => { if (markSeen) markTourSeen(name); d.destroy(); };
      popover.footerButtons.insertBefore(skip, popover.footerButtons.firstChild);
    },
    onDestroyed: () => { if (markSeen) markTourSeen(name); opts?.onDestroyed?.(); },
  });
  return d;
}