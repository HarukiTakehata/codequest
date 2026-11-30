import { useCallback } from "react";
import { ClassicDialoguePlayer as SharedClassicDialoguePlayer, type DialogueTraceEntry } from "@codequest/classic-dialogue-ui";
import "@codequest/classic-dialogue-ui/styles.css";
import type { ClassicDialogue, ClassicLevelDetail } from "../api";
import { useI18n } from "../i18n/I18nProvider";
import { AUDIO_EXTS, IMAGE_EXTS, resolveClassicMediaCandidates } from "../classic-media";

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
}

export function ClassicDialoguePlayer({ dialogue, speakers, variables, courseId, media, mediaUrls, isCompleted, onComplete }: Props) {
  const { t } = useI18n();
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
    />
  );
}
