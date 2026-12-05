import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ClassicDialoguePlayer as SharedClassicDialoguePlayer,
  type ClassicDialogueControls,
  type DialoguePlaybackNode,
  type DialogueTraceEntry,
} from "@codequest/classic-dialogue-ui";
import "@codequest/classic-dialogue-ui/styles.css";
import type { ClassicDialogue, ClassicLevelDetail } from "../api";
import { useI18n } from "../i18n/I18nProvider";
import { AUDIO_EXTS, IMAGE_EXTS, resolveClassicMediaCandidates } from "../classic-media";
import { createTour, getClassicGuideStep, getClassicTourSteps, nextClassicGuideState, type ActiveGuideState } from "../tour";

export type { DialogueTraceEntry };

interface Props {
  dialogue: ClassicDialogue;
  speakers: ClassicLevelDetail["speakers"];
  variables: Record<string, unknown>;
  courseId: string;
  media?: Record<string, string[]>;
  /** Editor preview: media already decoded from the local draft pack. */
  mediaUrls?: { images: Record<string, string[]>; audio: Record<string, string[]> };
  isCompleted?: (levelId: string) => boolean;
  onComplete: (trace: DialogueTraceEntry[]) => void;
  placeholder?: ReactNode;
  onControls?: (controls: ClassicDialogueControls | null) => void;
}

export function ClassicDialoguePlayer({
  dialogue, speakers, variables, courseId, media, mediaUrls, isCompleted, onComplete, placeholder, onControls,
}: Props) {
  const { t } = useI18n();
  const [controls, setControls] = useState<ClassicDialogueControls | null>(null);
  const [guide, setGuide] = useState<ActiveGuideState | null>(null);
  const tourRef = useRef<ReturnType<typeof createTour> | null>(null);
  const handledGuides = useRef(new Set<string>());
  const nodeMap = useMemo(() => new Map(dialogue.nodes.map((node) => [node.id, node])), [dialogue.nodes]);
  const guideNodeIds = useMemo(() => new Set(getClassicTourSteps(dialogue, t).map((step) => step.nodeId)), [dialogue, t]);
  const isGuideNode = useCallback((node: DialoguePlaybackNode) => guideNodeIds.has(node.id), [guideNodeIds]);

  const resolvePortraits = useCallback(
    (mediaId: string) => mediaUrls?.images[mediaId]
      ?? resolveClassicMediaCandidates(courseId, mediaId, IMAGE_EXTS, media),
    [courseId, media, mediaUrls],
  );
  const resolveVoices = useCallback(
    (mediaId: string) => mediaUrls?.audio[mediaId]
      ?? resolveClassicMediaCandidates(courseId, mediaId, AUDIO_EXTS, media),
    [courseId, media, mediaUrls],
  );

  const handleControls = useCallback((next: ClassicDialogueControls | null) => {
    setControls(next);
    onControls?.(next);
  }, [onControls]);

  const handleNodeChange = useCallback((playbackNode: DialoguePlaybackNode | undefined) => {
    const node = playbackNode ? nodeMap.get(playbackNode.id) : undefined;
    const step = getClassicGuideStep(node, t);
    const key = step && node?.guide
      ? `${node.id}\u0000${node.guide.target}\u0000${node.guide.title ?? ""}\u0000${node.text ?? ""}`
      : null;
    // Build one chain for the whole dialogue so every popover reports the same
    // total (e.g. 2 of 3) instead of a fresh 1 of 1 tour per guide node.
    const chain = step ? getClassicTourSteps(dialogue, t) : [];
    setGuide((current) => nextClassicGuideState(current, playbackNode?.id, step, key, handledGuides.current, chain));
  }, [dialogue, nodeMap, t]);

  // 引导步骤替换当前对话帧，而不是叠在对话框之上。
  // 用户完成或跳过后，保留隐藏状态直到 playback 真正推进到下一节点，避免闪回。
  useLayoutEffect(() => {
    if (!guide) return;
    let disposed = false;
    handledGuides.current.add(guide.key);
    const tour = createTour("classic", t, guide.chain, {
      markSeen: false,
      // The dialogue cannot rewind, so only expose forward/close actions. Next advances one
      // guided line; skip/close exits the whole contiguous guide segment.
      showButtons: ["next", "close"],
      closeOnNext: true,
      onFinish: (mode) => {
        if (disposed) return;
        setGuide((current) => current?.nodeId === guide.nodeId ? { ...current, finishing: mode } : current);
      },
    });
    tourRef.current = tour;
    tour.drive(guide.index);
    return () => {
      disposed = true;
      tourRef.current = null;
      tour.destroy();
    };
  }, [guide?.chain, guide?.index, guide?.nodeId, guide?.step, t]);

  useLayoutEffect(() => {
    if (!guide?.finishing || !controls?.canSkip) return;
    if (guide.finishing === "skip" && controls.skipGuide) controls.skipGuide();
    else controls.skip();
  }, [controls, guide?.finishing]);

  return (
    <SharedClassicDialoguePlayer
      dialogue={dialogue}
      speakers={speakers}
      variables={variables}
      isCompleted={isCompleted}
      onComplete={onComplete}
      portraitCandidates={resolvePortraits}
      voiceCandidates={resolveVoices}
      labels={{
        dialogue: t("classic.dialogue"),
        dialogueMode: t("classic.dialogueMode"),
        manual: t("classic.dialogueManual"),
        auto: t("classic.dialogueAuto"),
        skip: t("classic.dialogueSkip"),
        next: t("classic.dialogueNext"),
        manualHint: t("classic.dialogueManualHint"),
        choice: t("classic.dialogueChoice"),
        replayVoice: t("classic.dialogueReplayVoice"),
      }}
      testId="classic-dialogue-frame"
      placeholder={placeholder}
      onControls={handleControls}
      onNodeChange={handleNodeChange}
      isGuideNode={isGuideNode}
      hideFrame={Boolean(guide)}
      paused={Boolean(guide)}
    />
  );
}
