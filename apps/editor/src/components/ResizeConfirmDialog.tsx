import { useEffect, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { useEditorI18n, type EditorKey } from "../i18n/editorStrings";
import type { ResizeImpact } from "../model/map-ops";

interface ResizeConfirmDialogProps {
  impact: ResizeImpact;
  width: number;
  height: number;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Shown only when a shrink would discard content; `impact` is computed before any mutation. */
export function ResizeConfirmDialog({ impact, width, height, onCancel, onConfirm }: ResizeConfirmDialogProps) {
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

  const sampleText = impact.samples
    .map((sample) => tx(`cx.resize.sample.${sample.kind}` as EditorKey, { x: sample.x, y: sample.y }))
    .join(", ");

  return (
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <section
        className="modal" role="dialog" aria-modal="true" aria-labelledby="resize-confirm-title"
        aria-describedby="resize-confirm-body" data-testid="resize-confirm-dialog"
        onKeyDown={(event) => { if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation(); }}
      >
        <div className="section-heading">
          <h2 id="resize-confirm-title"><AlertTriangle size={16} aria-hidden="true" />{tx("cx.resize.title")}</h2>
        </div>
        <p id="resize-confirm-body">{tx("cx.resize.intro", { width, height })}</p>
        <ul className="resize-impact">
          {impact.tiles > 0 && <li>{tx("cx.resize.tiles", { count: impact.tiles })}</li>}
          {impact.collisions > 0 && <li>{tx("cx.resize.collisions", { count: impact.collisions })}</li>}
          {impact.objects > 0 && <li>{tx("cx.resize.objects", { count: impact.objects })}</li>}
          {impact.zones > 0 && <li>{tx("cx.resize.zones", { count: impact.zones })}</li>}
          {impact.spawn && <li>{tx("cx.resize.spawn")}</li>}
        </ul>
        {sampleText && <p className="hint">{tx("cx.resize.samples", { samples: sampleText })}</p>}
        <div className="resize-actions">
          <button ref={cancelRef} type="button" className="button button-outline" onClick={onCancel} data-testid="resize-cancel">{tx("cx.resize.cancel")}</button>
          <button type="button" className="button button-danger" onClick={onConfirm} data-testid="resize-confirm">{tx("cx.resize.confirm")}</button>
        </div>
      </section>
    </div>
  );
}
