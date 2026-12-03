import { useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import type { DialoguePlaybackPhase } from "./playback";

interface Props {
  name?: string;
  subtitle?: string;
  portraitUrl?: string;
  phase: DialoguePlaybackPhase;
  manual: boolean;
  manualHint?: boolean;
  manualHintLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
  onPortraitError?: () => void;
  onAnimationEnd?: (event: AnimationEvent<HTMLDivElement>) => void;
  testId?: string;
  fixed?: boolean;
  /** Replaces the default fixed-frame placeholder in document flow. */
  placeholder?: ReactNode;
}

function DownArrow() {
  return (
    <svg viewBox="0 0 24 24" width="1.25rem" height="1.25rem" fill="none" aria-hidden="true">
      <path d="M12 4v15m0 0-6-6m6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ClassicDialogueFrame({
  name, subtitle, portraitUrl, phase, manual, manualHint = false, manualHintLabel,
  children, footer, onPortraitError, onAnimationEnd, testId, fixed = false, placeholder,
}: Props) {
  const [failedPortrait, setFailedPortrait] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [placeholderSize, setPlaceholderSize] = useState({ width: 0, height: 0 });
  useEffect(() => { setFailedPortrait(null); }, [portraitUrl]);
  const hasPortrait = Boolean(portraitUrl && failedPortrait !== portraitUrl);
  const fixedPlacement = fixed ? (hasPortrait ? "top-left" : "mid-top") : undefined;

  useLayoutEffect(() => {
    if (!fixed || !frameRef.current) return;
    const frame = frameRef.current;
    const measure = () => {
      const rect = frame.getBoundingClientRect();
      setPlaceholderSize({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fixed, hasPortrait]);

  return (
    <>
      {fixed && (placeholder !== undefined ? placeholder : (
        <div
          className="classic-dialogue-frame-placeholder"
          data-placement={fixedPlacement}
          data-testid={testId ? `${testId}-placeholder` : undefined}
          aria-hidden="true"
          style={{ width: placeholderSize.width, height: placeholderSize.height }}
        />
      ))}
      <div
        ref={frameRef}
        className="classic-dialogue-frame"
        data-variant={hasPortrait ? "portrait" : "plain"}
        data-phase={phase}
        data-fixed-placement={fixedPlacement}
        data-testid={testId}
        onAnimationEnd={(event) => { if (event.target === event.currentTarget) onAnimationEnd?.(event); }}
      >
        {hasPortrait && (
          <div className="classic-dialogue-avatar" aria-hidden="true">
            <img
              src={portraitUrl}
              alt=""
              onError={() => {
                setFailedPortrait(portraitUrl ?? null);
                onPortraitError?.();
              }}
            />
          </div>
        )}
        <div className="classic-dialogue-panel">
          {(name || subtitle) && (
            <header className="classic-dialogue-nameplate">
              {name && <strong className="classic-dialogue-name">{name}</strong>}
              {subtitle && <span className="classic-dialogue-subtitle">{subtitle}</span>}
            </header>
          )}
          <div className="classic-dialogue-content">{children}</div>
          {((manual && manualHint) || footer) && (
            <footer className="classic-dialogue-panel-actions">
              {manual && manualHint && (
                <div className="classic-dialogue-manual-hint" role="img" aria-label={manualHintLabel}>
                  <DownArrow />
                </div>
              )}
              {footer}
            </footer>
          )}
        </div>
      </div>
    </>
  );
}
