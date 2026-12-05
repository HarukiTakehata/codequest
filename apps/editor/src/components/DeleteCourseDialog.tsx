import { useEffect, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";

interface DeleteCourseDialogProps {
  heading: string;
  message: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  testId?: string;
  confirmTestId?: string;
}

/** Shared destructive-action confirmation; the caller decides what gets removed. */
export function DeleteCourseDialog({
  heading, message, confirmLabel, onCancel, onConfirm,
  testId = "delete-course-dialog", confirmTestId = "delete-course-confirm",
}: DeleteCourseDialogProps) {
  const { tx } = useEditorI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onCancel(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <section
        className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-course-title"
        aria-describedby="delete-course-body" data-testid={testId}
        onKeyDown={(event) => { if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation(); }}
      >
        <div className="section-heading">
          <h2 id="delete-course-title"><AlertTriangle size={16} aria-hidden="true" />{heading}</h2>
        </div>
        <p id="delete-course-body">{message}</p>
        <div className="resize-actions">
          <button ref={cancelRef} type="button" className="button button-outline" onClick={onCancel} data-testid="delete-course-cancel">
            {tx("cx.wizard.cancel")}
          </button>
          <button type="button" className="button button-danger" onClick={onConfirm} data-testid={confirmTestId}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
