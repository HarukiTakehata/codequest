import { driver, type AllowedButtons, type DriveStep, type Driver } from "driver.js";
import type { ClassicGuideTarget } from "../../../../src/lib/classic/format";
import type { ClassicDialogue } from "../api";

export type TourName = "classic";
export interface TourStep { nodeId: string; element: string; title: string; description: string }
export interface ActiveGuideState {
  nodeId: string;
  step: TourStep;
  /** Stable key used to remember that this guide was actually shown. */
  key: string;
  /** All guide steps in this dialogue, used for a stable 1 of N progress label. */
  chain: TourStep[];
  /** Index of `step` inside `chain`. */
  index: number;
  /** The tour closed; `next` advances one line, `skip` exits the whole guide segment. */
  finishing: false | "next" | "skip";
}

function sameStep(left: TourStep, right: TourStep): boolean {
  return left.nodeId === right.nodeId
    && left.element === right.element
    && left.title === right.title
    && left.description === right.description;
}

function sameChain(left: TourStep[], right: TourStep[]): boolean {
  return left.length === right.length && left.every((step, index) => sameStep(step, right[index]!));
}

/**
 * Resolve the guide state for the active playback node.
 * An active guide belongs to its line node only: once playback advances to a
 * node without guide metadata, the state must clear so hideFrame/paused and
 * the finishing skip effect do not leak into the following dialogue.
 */
export function nextClassicGuideState(
  current: ActiveGuideState | null,
  nodeId: string | undefined,
  step: TourStep | null,
  key: string | null,
  handled: Set<string>,
  chain: TourStep[] = [],
): ActiveGuideState | null {
  if (!nodeId || !step || !key) return null;
  const sequence = chain.length > 0 ? chain : [step];
  const found = sequence.findIndex((item) => item.nodeId === step.nodeId);
  // Keep the active target correct even if the chain was computed while a
  // future target was temporarily absent from the DOM.
  const nextChain = found >= 0 ? sequence : [step];
  const nextIndex = found >= 0 ? found : 0;
  if (current?.nodeId === nodeId && sameStep(current.step, step)) {
    // The editor can add/remove guide nodes while this popover is open. Refresh
    // the chain so the progress changes from 1 of 1 to 1 of N without a reload.
    if (current.finishing || sameChain(current.chain, nextChain)) return current;
    return { ...current, chain: nextChain, index: nextIndex };
  }
  if (handled.has(key)) return current?.nodeId === nodeId ? current : null;
  // Keep this resolver pure: it runs inside a React state updater, which
  // StrictMode may invoke twice in development. The caller marks `handled`
  // only after the tour is actually driven.
  return { nodeId, step, key, chain: nextChain, index: nextIndex, finishing: false };
}
const TOUR_KEY = "codequest-tour-classic-v1";
const GUIDE_SELECTORS: Record<ClassicGuideTarget, string> = {
  levels: '[data-tour="classic-levels"]',
  level: '[data-tour="classic-level-card"]',
  overview: '[data-tour="classic-level-head"]',
  document: '[data-tour="classic-document"]',
  problem: '[data-tour="classic-problem"]',
  editor: '[data-tour="classic-editor"]',
  actions: '[data-tour="classic-actions"]',
  goals: '[data-tour="classic-goals"]',
  testcases: '[data-tour="classic-testcases"]',
  judge: '[data-tour="classic-judge"]',
  result: '[data-tour="classic-judge-result"]',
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
    nodeId: node.id,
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
  opts?: {
    markSeen?: boolean;
    onDestroyed?: () => void;
    /** Hide driver.js buttons that do not make sense for a dialogue-bound guide. */
    showButtons?: AllowedButtons[];
    /** Treat Next/Done as "close this guide and advance the dialogue". */
    closeOnNext?: boolean;
    /** Reports why the tour closed so dialogue guides can distinguish next-step from skip-segment. */
    onFinish?: (mode: "next" | "skip") => void;
  },
): Driver {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const markSeen = opts?.markSeen !== false;
  const driveSteps: DriveStep[] = steps.map((s) => ({ element: s.element, popover: { title: s.title, description: s.description, side: "bottom", align: "start", popoverClass: "codequest-tour-popover" } }));
  let instance: Driver | null = null;
  let finishReason: "next" | "skip" | null = null;
  const finish = (mode: "next" | "skip") => {
    finishReason = mode;
    opts?.onFinish?.(mode);
  };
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
    ...(opts?.showButtons ? { showButtons: opts.showButtons } : {}),
    ...(opts?.closeOnNext ? { onNextClick: () => { finish("next"); instance?.destroy(); } } : {}),
    ...(opts?.onFinish ? { onCloseClick: () => { finish("skip"); instance?.destroy(); } } : {}),
    steps: driveSteps,
    onPopoverRender: (popover) => {
      const noShow = document.createElement("button");
      noShow.type = "button";
      noShow.className = "driver-popover-btn driver-tour-noshow";
      noShow.textContent = t("tour.noShowAgain");
      noShow.dataset.testid = "tour-noshow";
      noShow.onclick = () => { finish("skip"); markTourSeen(name); d.destroy(); };
      if (markSeen) popover.footerButtons.insertBefore(noShow, popover.footerButtons.firstChild);
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "driver-popover-btn driver-tour-skip";
      skip.textContent = t("tour.skip");
      skip.dataset.testid = "tour-skip";
      skip.onclick = () => { finish("skip"); if (markSeen) markTourSeen(name); d.destroy(); };
      popover.footerButtons.insertBefore(skip, popover.footerButtons.firstChild);
    },
    onDestroyed: () => {
      // X / overlay / keyboard dismissal has no explicit finish hook; treat it as skipping the segment.
      if (!finishReason) finish("skip");
      if (markSeen) markTourSeen(name);
      opts?.onDestroyed?.();
    },
  });
  instance = d;
  return d;
}
