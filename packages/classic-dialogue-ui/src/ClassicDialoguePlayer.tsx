import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Music2 } from "lucide-react";
import { ClassicDialogueFrame } from "./ClassicDialogueFrame";
import { useClassicDialoguePlayback } from "./useClassicDialoguePlayback";
import type {
  DialoguePlaybackDialogue, DialoguePlaybackMode, DialoguePlaybackNode, DialoguePlaybackSpeaker, DialogueTraceEntry,
} from "./playback";

export interface ClassicDialoguePlayerLabels {
  dialogue: string;
  dialogueMode: string;
  manual: string;
  auto: string;
  skip: string;
  next: string;
  manualHint: string;
  choice: string;
}

export interface ClassicDialogueControls {
  mode: DialoguePlaybackMode;
  setMode: (mode: DialoguePlaybackMode) => void;
  skip: () => void;
  canSkip: boolean;
}

interface Props {
  dialogue: DialoguePlaybackDialogue;
  /** Project-level speaker registry resolved against node.speakerId. */
  speakers: DialoguePlaybackSpeaker[];
  variables: Record<string, unknown>;
  isCompleted?: (levelId: string) => boolean;
  onComplete: (trace: DialogueTraceEntry[]) => void;
  portraitCandidates: (mediaId: string) => string[];
  voiceCandidates: (mediaId: string) => string[];
  labels: ClassicDialoguePlayerLabels;
  keyboard?: boolean;
  fixed?: boolean;
  testId?: string;
  placeholder?: ReactNode;
  onControls?: (controls: ClassicDialogueControls | null) => void;
  /** Fires before paint whenever the active playback node changes. */
  onNodeChange?: (node: DialoguePlaybackNode | undefined) => void;
  /** Hide the dialogue frame while an external guide replaces this step. */
  hideFrame?: boolean;
  /** Freeze auto-advance and keyboard shortcuts while the guide is shown. */
  paused?: boolean;
}

export function ClassicDialoguePlayer({
  dialogue,
  speakers,
  variables,
  isCompleted,
  onComplete,
  portraitCandidates,
  voiceCandidates,
  labels,
  keyboard = true,
  fixed = true,
  testId = "classic-dialogue-frame",
  placeholder,
  onControls,
  onNodeChange,
  hideFrame = false,
  paused = false,
}: Props) {
  const playback = useClassicDialoguePlayback({
    dialogue, initialVariables: variables, isCompleted, onComplete, keyboard, paused,
  });
  const { node, shown, typing, phase, mode, setMode, done, options, transitioning, advance, choose, skip, completePhase } = playback;
  const speakerInfo = speakers.find((speaker) => speaker.id === node?.speakerId);
  const portraits = useMemo(
    () => speakerInfo?.portraitMediaId ? portraitCandidates(speakerInfo.portraitMediaId) : [],
    [portraitCandidates, speakerInfo?.portraitMediaId],
  );
  const [portraitIdx, setPortraitIdx] = useState(0);
  useEffect(() => { setPortraitIdx(0); }, [speakerInfo?.portraitMediaId]);
  const portraitUrl = portraits[portraitIdx] ?? "";

  const voiceKey = node?.type === "line" ? (node.voiceMediaId ?? "") : "";
  const voices = useMemo(
    () => voiceKey ? voiceCandidates(voiceKey) : [],
    [voiceCandidates, voiceKey],
  );
  const [voiceIdx, setVoiceIdx] = useState(0);
  const voiceRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { setVoiceIdx(0); }, [node?.id, voiceKey]);
  useEffect(() => {
    const url = voices[voiceIdx];
    if (hideFrame || !url) { voiceRef.current?.pause(); return; }
    const audio = new Audio(url);
    voiceRef.current = audio;
    audio.onerror = () => setVoiceIdx((index) => index + 1);
    void audio.play().catch(() => setVoiceIdx((index) => index + 1));
    return () => { audio.pause(); audio.src = ""; audio.onerror = null; };
  }, [hideFrame, voices, voiceIdx]);

  useLayoutEffect(() => { onNodeChange?.(node); }, [node, onNodeChange]);

  const text = node?.type === "line" ? node.text ?? "" : node?.type === "choice" ? node.prompt ?? "" : "";
  const ready = phase === "ready" && !typing && !transitioning && !done;
  const onPortraitError = useCallback(() => setPortraitIdx((index) => index + 1), []);

  useEffect(() => {
    if (!onControls) return;
    if (node?.type === "end") {
      onControls(null);
      return () => onControls(null);
    }
    onControls({ mode, setMode, skip, canSkip: !done && !transitioning });
    return () => onControls(null);
  }, [done, mode, node?.type, onControls, setMode, skip, transitioning]);

  // A guided line replaces the dialogue frame with the external guide. Keep the
  // in-flow placeholder (judge workspace) so guide targets remain visible.
  if (hideFrame) return <>{placeholder}</>;

  // END nodes are never shown: the hook finishes from the previous line's exit
  // animation, so no empty dialog box can flash before the player closes.
  if (node?.type === "end") return null;

  return (
    <section className="classic-dialogue" aria-label={labels.dialogue} data-tour="classic-dialogue">
      <ClassicDialogueFrame
        name={speakerInfo?.name}
        subtitle={speakerInfo?.subtitle}
        portraitUrl={portraitUrl}
        phase={phase}
        manual={mode === "manual"}
        manualHint={ready && node?.type === "line"}
        manualHintLabel={labels.manualHint}
        onPortraitError={onPortraitError}
        onAnimationEnd={completePhase}
        testId={testId}
        fixed={fixed}
        placeholder={placeholder}
        footer={ready && node?.type === "line" ? (
          <button type="button" className="button button-primary" onClick={advance}>{labels.next}</button>
        ) : undefined}
      >
        <p className="classic-dialogue-text" aria-hidden="true">{shown}{typing ? <span className="classic-dialogue-caret" /> : null}</p>
        <span className="classic-dialogue-live" aria-live="polite">{ready ? text : ""}</span>
        {node?.type === "line" && node.voiceMediaId && <p className="classic-dialogue-voice"><Music2 size={13} aria-hidden="true" /> {node.voiceMediaId}</p>}
        {node?.type === "choice" && ready && (
          <div className="classic-dialogue-choices" aria-label={labels.choice}>
            {options.map((option, index) => (
              <button key={option.id} type="button" className="button button-outline classic-dialogue-choice"
                onClick={() => choose(option.id)}>
                <span aria-hidden="true">{index + 1}.</span> {option.text}
              </button>
            ))}
          </div>
        )}
      </ClassicDialogueFrame>
    </section>
  );
}
