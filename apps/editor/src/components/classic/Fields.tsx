import { useState, type DragEvent, type ReactNode } from "react";
import { CLASSIC_MEDIA_DRAG_TYPE } from "../../classic/media";

interface CheckboxFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
  hint?: string;
}

/** Shared checkbox row for binary level options such as "has a challenge". */
export function CheckboxField({ label, checked, onChange, testId, hint }: CheckboxFieldProps) {
  return (
    <label className="classic-checkbox">
      <input type="checkbox" checked={checked} data-testid={testId} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
      {hint && <small>{hint}</small>}
    </label>
  );
}

interface FieldProps {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  testId?: string;
  type?: "text" | "number";
  multiline?: boolean;
  options?: Array<{ value: string; label: string }>;
  hint?: string;
  children?: ReactNode;
  disabled?: boolean;
  /** Text inputs can accept a dragged classic asset and replace their value with its media-id. */
  onMediaDrop?: (mediaId: string) => void;
}

function hasMediaDrag(event: DragEvent<HTMLElement>): boolean {
  return event.dataTransfer.types.includes(CLASSIC_MEDIA_DRAG_TYPE);
}

/** Small shared form row so every classic panel uses the same labels and theme variables. */
export function Field({ label, value, onChange, testId, type = "text", multiline = false, options, hint, children, disabled, onMediaDrop }: FieldProps) {
  const [mediaDragOver, setMediaDragOver] = useState(false);
  const dropProps = onMediaDrop ? {
    onDragOver: (event: DragEvent<HTMLInputElement>) => {
      if (!hasMediaDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setMediaDragOver(true);
    },
    onDragLeave: () => setMediaDragOver(false),
    onDrop: (event: DragEvent<HTMLInputElement>) => {
      if (!hasMediaDrag(event)) return;
      event.preventDefault();
      setMediaDragOver(false);
      const mediaId = event.dataTransfer.getData(CLASSIC_MEDIA_DRAG_TYPE);
      if (mediaId.trim()) onMediaDrop(mediaId.trim());
    },
  } : {};
  const inputClass = `field${mediaDragOver ? " is-media-drop-target" : ""}`;

  return (
    <label className="classic-field">
      <span>{label}</span>
      {options ? (
        <select className="field" value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId} disabled={disabled}>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : multiline ? (
        <textarea className="field" rows={3} value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId} disabled={disabled} />
      ) : (
        <input className={inputClass} type={type} value={value} onChange={(event) => onChange(event.target.value)}
          data-testid={testId} disabled={disabled} {...dropProps} />
      )}
      {hint && <small>{hint}</small>}
      {children}
    </label>
  );
}

interface RowProps {
  title: string;
  help?: ReactNode;
  children: ReactNode;
  testId?: string;
}

export function PanelSection({ title, help, children, testId }: RowProps) {
  return (
    <section className="classic-panel-section" data-testid={testId}>
      <div className="section-heading">
        <h3>{title}</h3>
        {help}
      </div>
      {children}
    </section>
  );
}
