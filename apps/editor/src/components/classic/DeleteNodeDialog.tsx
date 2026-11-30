import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { useEditorI18n } from "../../i18n/editorStrings";

interface DeleteNodeDialogProps {
  nodeId: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteNodeDialog({ nodeId, onCancel, onConfirm }: DeleteNodeDialogProps) {
  const { tx } = useEditorI18n();
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
      if (!buttons?.length) return;
      const first = buttons[0]!;
      const last = buttons[buttons.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      previousFocus?.focus();
    };
  }, [onCancel]);

  return createPortal(
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <section
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="classic-delete-node-title"
        aria-describedby="classic-delete-node-description"
        data-testid="classic-delete-node-dialog"
      >
        <div className="section-heading">
          <h2 id="classic-delete-node-title"><AlertTriangle size={16} aria-hidden="true" />{tx("cx.classic.deleteNode.title")}</h2>
        </div>
        <p id="classic-delete-node-description">{tx("cx.classic.deleteNode.body", { id: nodeId })}</p>
        <div className="resize-actions">
          <button ref={cancelRef} type="button" className="button button-outline" onClick={onCancel} data-testid="classic-delete-node-cancel">
            {tx("cx.classic.deleteNode.cancel")}
          </button>
          <button type="button" className="button button-danger" onClick={onConfirm} data-testid="classic-delete-node-confirm">
            {tx("cx.classic.deleteNode.confirm")}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
