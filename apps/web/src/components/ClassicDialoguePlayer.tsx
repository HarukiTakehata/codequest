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
import { createTour, getClassicGuideStep, type TourStep } from "../tour";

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

interface ActiveGuide {
  nodeId: string;
  step: TourStep;
  /** The tour closed; keep the dialogue hidden until the playback advances. */
  finishing: boolean;
}

function sameStep(left: TourStep, right: TourStep): boolean {
  return left.element === right.element && left.title === right.title && left.description === right.description;
}

export function ClassicDialoguePlayer({
  dialogue, speakers, variables, courseId, media, mediaUrls, isCompleted, onComplete, placeholder, onControls,
}: Props) {
  const { t } = useI18n();
  const [controls, setControls] = useState<ClassicDialogueControls | null>(null);
  const [guide, setGuide] = useState<ActiveGuide | null>(null);
  const tourRef = useRef<ReturnType<typeof createTour> | null>(null);
  const handledGuides = useRef(new Set<string>());
  const nodeMap = useMemo(() => new Map(dialogue.nodes.map((node) => [node.id, node])), [dialogue.nodes]);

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
    setGuide((current) => {
      if (!step || !key) return current?.nodeId === playbackNode?.id ? null : current;
      if (current?.nodeId === node!.id && sameStep(current.step, step)) return current;
      if (handledGuides.current.has(key)) return current?.nodeId === node!.id ? current : null;
      handledGuides.current.add(key);
      return { nodeId: node!.id, step, finishing: false };
    });
  }, [nodeMap, t]);

  // 引导步骤替换当前对话帧，而不是叠在对话框之上。
  // 用户完成或跳过后，保留隐藏状态直到 playback 真正推进到下一节点，避免闪回。
  useLayoutEffect(() => {
    if (!guide) return;
    let disposed = false;
    const tour = createTour("classic", t, [guide.step], {
      markSeen: false,
      onDestroyed: () => {
        if (disposed) return;
        setGuide((current) => current?.nodeId === guide.nodeId ? { ...current, finishing: true } : current);
      },
    });
    tourRef.current = tour;
    tour.drive();
    return () => {
      disposed = true;
      tourRef.current = null;
      tour.destroy();
    };
  }, [guide?.nodeId, guide?.step, t]);

  useLayoutEffect(() => {
    if (!guide?.finishing || !controls?.canSkip) return;
    controls.skip();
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
      }}
      testId="classic-dialogue-frame"
      placeholder={placeholder}
      onControls={handleControls}
      onNodeChange={handleNodeChange}
      hideFrame={Boolean(guide)}
      paused={Boolean(guide)}
    />
  );
}
