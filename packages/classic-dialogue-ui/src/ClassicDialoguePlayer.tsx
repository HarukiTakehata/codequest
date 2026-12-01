import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Music2 } from "lucide-react";
import { ClassicDialogueFrame } from "./ClassicDialogueFrame";
import { useClassicDialoguePlayback } from "./useClassicDialoguePlayback";
import type { DialoguePlaybackDialogue, DialoguePlaybackSpeaker, DialogueTraceEntry } from "./playback";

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
}: Props) {
  const playback = useClassicDialoguePlayback({ dialogue, initialVariables: variables, isCompleted, onComplete, keyboard });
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
    if (!url) { voiceRef.current?.pause(); return; }
    const audio = new Audio(url);
    voiceRef.current = audio;
    audio.onerror = () => setVoiceIdx((index) => index + 1);
    void audio.play().catch(() => setVoiceIdx((index) => index + 1));
    return () => { audio.pause(); audio.src = ""; audio.onerror = null; };
  }, [voices, voiceIdx]);

  const text = node?.type === "line" ? node.text ?? "" : node?.type === "choice" ? node.prompt ?? "" : "";
  const ready = phase === "ready" && !typing && !transitioning && !done;
  const onPortraitError = useCallback(() => setPortraitIdx((index) => index + 1), []);

  // END nodes are never shown: the hook finishes from the previous line's exit
  // animation, so no empty dialog box can flash before the player closes.
  if (node?.type === "end") return null;

  return (
    <section className="classic-dialogue" aria-label={labels.dialogue}>
      <div className="classic-dialogue-head">
        <div>
          <p className="eyebrow">{labels.dialogue}</p>
          <h3>{dialogue.title}</h3>
        </div>
        <div className="classic-dialogue-actions">
          <div className="classic-dialogue-mode" role="group" aria-label={labels.dialogueMode}>
            <button type="button" className="button button-ghost button-small" aria-pressed={mode === "manual"}
              onClick={() => setMode("manual")}>{labels.manual}</button>
            <button type="button" className="button button-ghost button-small" aria-pressed={mode === "auto"}
              onClick={() => setMode("auto")}>{labels.auto}</button>
          </div>
          <button type="button" className="button button-ghost" onClick={skip} disabled={done || transitioning}>{labels.skip}</button>
        </div>
      </div>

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
