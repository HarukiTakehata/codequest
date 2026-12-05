import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { classicMediaReferences, mediaIdForPath } from "../../classic/media";
import type { ClassicDocument } from "../../classic/model";
import { useEditorI18n } from "../../i18n/editorStrings";

interface Props {
  doc: ClassicDocument;
  path: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ClassicMediaDeleteDialog({ doc, path, onCancel, onConfirm }: Props) {
  const { tx } = useEditorI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const references = classicMediaReferences(doc, path);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  return createPortal(
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="classic-media-delete-title"
        aria-describedby="classic-media-delete-description" data-testid="classic-media-delete-dialog">
        <div className="section-heading">
          <h2 id="classic-media-delete-title"><AlertTriangle size={16} aria-hidden="true" />{tx("cx.asset.deleteTitle")}</h2>
        </div>
        <p id="classic-media-delete-description">{tx("cx.asset.deleteBody", { path, mediaId: mediaIdForPath(path) })}</p>
        {references.length > 0 && <div className="classic-media-delete-refs">
          <p>{tx("cx.asset.deleteReferenced", { count: references.length })}</p>
          <ul>
            {references.map((reference) => <li key={`${reference.kind}:${reference.kind === "speaker-portrait" ? reference.speakerId : `${reference.dialogueId}:${reference.kind === "dialogue-voice" ? reference.nodeId : ""}`}`}>
              {reference.kind === "speaker-portrait" && tx("cx.asset.refSpeaker", { name: reference.name })}
              {reference.kind === "dialogue-background" && tx("cx.asset.refBackground", { title: reference.title })}
              {reference.kind === "dialogue-voice" && tx("cx.asset.refVoice", { title: reference.title, node: reference.nodeId })}
            </li>)}
          </ul>
        </div>}
        <div className="resize-actions">
          <button ref={cancelRef} type="button" className="button button-outline" onClick={onCancel} data-testid="classic-media-delete-cancel">
            {tx("cx.wizard.cancel")}
          </button>
          <button type="button" className="button button-danger" onClick={onConfirm} data-testid="classic-media-delete-confirm">
            {tx("cx.asset.deleteConfirm")}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
