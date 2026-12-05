import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  dialogueText, resolveGuideSkipTarget, resolvePlaybackTarget, visiblePlaybackOptions,
  type DialoguePlaybackDialogue, type DialoguePlaybackMode, type DialoguePlaybackNode,
  type DialoguePlaybackPhase, type DialoguePlaybackTarget, type DialogueTraceEntry,
} from "./playback";

interface Options {
  dialogue: DialoguePlaybackDialogue;
  initialVariables: Record<string, unknown>;
  isCompleted?: (levelId: string) => boolean;
  onComplete: (trace: DialogueTraceEntry[]) => void;
  keyboard?: boolean;
  /** Freeze auto-advance and keyboard shortcuts while an external guide is shown. */
  paused?: boolean;
  /** Identifies lines that belong to the contiguous driver.js guide segment. */
  isGuideNode?: (node: DialoguePlaybackNode) => boolean;
}

function safeTarget(
  dialogue: DialoguePlaybackDialogue,
  nodeId: string | undefined,
  variables: Record<string, unknown>,
  trace: DialogueTraceEntry[],
  isCompleted: (levelId: string) => boolean,
): DialoguePlaybackTarget {
  try {
    return resolvePlaybackTarget(dialogue, nodeId, variables, trace, isCompleted);
  } catch {
    return { nodeId: nodeId ?? dialogue.startNodeId, variables: { ...variables }, trace, done: false };
  }
}

export function useClassicDialoguePlayback({
  dialogue, initialVariables, isCompleted, onComplete, keyboard = false, paused = false, isGuideNode,
}: Options) {
  const completed = useCallback((levelId: string) => isCompleted?.(levelId) ?? false, [isCompleted]);
  const [nodeId, setNodeId] = useState(() => safeTarget(dialogue, dialogue.startNodeId, initialVariables, [], completed).nodeId);
  const [variables, setVariables] = useState<Record<string, unknown>>(() => ({ ...initialVariables }));
  const [trace, setTrace] = useState<DialogueTraceEntry[]>([]);
  const [shown, setShown] = useState("");
  const [phase, setPhase] = useState<DialoguePlaybackPhase>("entering");
  const [mode, setMode] = useState<DialoguePlaybackMode>("manual");
  const [done, setDone] = useState(false);
  const [reduced, setReduced] = useState(() => typeof window !== "undefined"
    && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const pendingCommit = useRef<(() => void) | null>(null);
  const finished = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const nodeMap = useMemo(() => new Map(dialogue.nodes.map((node) => [node.id, node])), [dialogue.nodes]);
  const node = nodeMap.get(nodeId);
  const text = dialogueText(node);
  const options = visiblePlaybackOptions(node ?? { id: "", type: "end" }, variables, completed);
  const typing = phase === "typing";
  const transitioning = phase === "entering" || phase === "exiting";

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const commitTarget = useCallback((target: DialoguePlaybackTarget) => {
    setNodeId(target.nodeId);
    setVariables(target.variables);
    setTrace(target.trace);
    setShown("");
    setDone(false);
  }, []);

  const transition = useCallback((commit: () => void, force = false) => {
    if (phase === "entering" || phase === "exiting") return;
    if (phase === "typing" && !force) {
      setShown(text);
      setPhase("ready");
      return;
    }
    pendingCommit.current = commit;
    setPhase("exiting");
  }, [phase, text]);

  const completePhase = useCallback(() => {
    if (phase === "exiting") {
      const commit = pendingCommit.current;
      pendingCommit.current = null;
      commit?.();
      // A finishing commit (END node) is terminal: re-entering would replay the
      // last line and render an empty frame before the player closes.
      if (finished.current) return;
      setPhase("entering");
      return;
    }
    if (phase !== "entering") return;
    if (node?.type === "end") {
      setShown("");
      setPhase("ready");
      return;
    }
    if (reduced || !dialogue.typewriter.enabled) {
      setShown(text);
      setPhase("ready");
      return;
    }
    setShown("");
    setPhase("typing");
  }, [dialogue.typewriter.enabled, node?.type, phase, reduced, text]);

  useEffect(() => {
    if (!transitioning) return;
    const timer = window.setTimeout(completePhase, reduced ? 0 : 420);
    return () => window.clearTimeout(timer);
  }, [completePhase, reduced, transitioning]);

  useEffect(() => {
    if (phase === "ready" && (node?.type === "line" || node?.type === "choice")) setShown(text);
  }, [node?.type, phase, text]);

  useEffect(() => {
    if (phase !== "typing") return;
    if (reduced || !dialogue.typewriter.enabled) {
      setShown(text);
      setPhase("ready");
      return;
    }
    let index = 0;
    const cps = Math.max(5, dialogue.typewriter.charsPerSecond || 30);
    const timer = window.setInterval(() => {
      index += 1;
      setShown(text.slice(0, index));
      if (index >= text.length) {
        window.clearInterval(timer);
        setPhase("ready");
      }
    }, Math.max(16, 1000 / cps));
    return () => window.clearInterval(timer);
  }, [dialogue.typewriter.charsPerSecond, dialogue.typewriter.enabled, phase, reduced, text]);

  const finish = useCallback((nextTrace = trace, force = true) => {
    if (finished.current) return;
    transition(() => {
      finished.current = true;
      setDone(true);
      onCompleteRef.current(nextTrace);
    }, force);
  }, [trace, transition]);

  const advance = useCallback(() => {
    if (phase === "entering" || phase === "exiting") return;
    if (phase === "typing") {
      setShown(text);
      setPhase("ready");
      return;
    }
    if (node?.type !== "line") return;
    const target = safeTarget(dialogue, node.next, variables, trace, completed);
    // Finish straight from the line's exit animation; never render the END node.
    if (target.done) { finish(target.trace); return; }
    transition(() => commitTarget(target));
  }, [commitTarget, completed, dialogue, finish, node, phase, text, trace, transition, variables]);

  const choose = useCallback((optionId: string) => {
    if (phase !== "ready" || node?.type !== "choice") return;
    const option = options.find((item) => item.id === optionId);
    if (!option) return;
    const nextTrace = [...trace, { nodeId: node.id, optionId }];
    const target = safeTarget(dialogue, option.next, variables, nextTrace, completed);
    if (target.done) { finish(target.trace); return; }
    transition(() => commitTarget(target));
  }, [commitTarget, completed, dialogue, finish, node, options, phase, trace, transition, variables]);

  const skip = useCallback(() => {
    if (finished.current || transitioning) return;
    if (node?.type === "choice") return;
    const target = safeTarget(dialogue, node?.type === "line" ? node.next : node?.id, variables, trace, completed);
    if (target.done) { finish(target.trace); return; }
    transition(() => commitTarget(target), true);
  }, [completed, dialogue, finish, node, trace, transition, transitioning, variables]);

  /** Escape the whole contiguous guide segment instead of advancing one guided line. */
  const skipGuide = useCallback(() => {
    if (finished.current || transitioning || node?.type !== "line") return;
    let target: DialoguePlaybackTarget;
    try {
      target = isGuideNode
        ? resolveGuideSkipTarget(dialogue, node.next, variables, trace, completed, isGuideNode)
        : safeTarget(dialogue, node.next, variables, trace, completed);
    } catch {
      target = safeTarget(dialogue, node.next, variables, trace, completed);
    }
    if (target.done) { finish(target.trace); return; }
    transition(() => commitTarget(target), true);
  }, [commitTarget, completed, dialogue, finish, isGuideNode, node, trace, transition, transitioning, variables]);

  useEffect(() => {
    const target = safeTarget(dialogue, dialogue.startNodeId, initialVariables, [], completed);
    pendingCommit.current = null;
    finished.current = false;
    setNodeId(target.nodeId);
    setVariables(target.variables);
    setTrace([]);
    setShown("");
    setDone(false);
    setPhase("entering");
  }, [completed, dialogue.id, dialogue.startNodeId, initialVariables]);

  useEffect(() => {
    if (paused || mode !== "auto" || phase !== "ready" || node?.type !== "line") return;
    const timer = window.setTimeout(advance, Math.max(0, dialogue.typewriter.autoAdvanceMs || 1200));
    return () => window.clearTimeout(timer);
  }, [advance, dialogue.typewriter.autoAdvanceMs, mode, node?.type, paused, phase]);

  useEffect(() => {
    if (node?.type === "end" && phase === "ready") finish(trace);
  }, [finish, node?.type, phase, trace]);

  useEffect(() => {
    if (!keyboard || paused) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, [contenteditable='true']")) return;
      if (event.key === "Escape") { event.preventDefault(); skip(); return; }
      if (node?.type === "line" && ["Enter", " ", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        advance();
        return;
      }
      if (node?.type === "choice" && /^[1-9]$/.test(event.key)) {
        const option = options[Number(event.key) - 1];
        if (option) { event.preventDefault(); choose(option.id); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, choose, keyboard, node?.type, options, paused, skip]);

  return {
    node, nodeId, variables, trace, shown, typing, phase, mode, setMode, done,
    options, transitioning, reduced, advance, choose, skip, skipGuide, completePhase,
  };
}
