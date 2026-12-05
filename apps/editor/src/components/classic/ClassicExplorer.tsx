import { useState, type DragEvent } from "react";
import { Eye, File, GripVertical, Music2, Pencil, Trash2, Upload } from "lucide-react";
import { useEditorI18n } from "../../i18n/editorStrings";
import {
  addDialogue, addLevel, moveLevel, removeDialogue, removeLevel, reorderDialogue, reorderLevel, type ClassicDocument, type ClassicUi,
} from "../../classic/model";
import {
  addClassicMedia, CLASSIC_MEDIA_DRAG_TYPE, mediaIdForPath, removeClassicMedia, type ClassicMediaUpload,
} from "../../classic/media";
import { ClassicMediaUploadDialog } from "./ClassicMediaUploadDialog";
import { ClassicMediaPreviewDialog } from "./ClassicMediaPreviewDialog";
import { ClassicMediaDeleteDialog } from "./ClassicMediaDeleteDialog";
import { ClassicMediaEditDialog } from "./ClassicMediaEditDialog";

interface Props {
  doc: ClassicDocument;
  ui: ClassicUi;
  onDoc: (next: ClassicDocument) => void;
  onUi: (patch: Partial<ClassicUi>) => void;
}

export function ClassicExplorer({ doc, ui, onDoc, onUi }: Props) {
  const { tx } = useEditorI18n();
  const mediaFiles = Object.keys(doc.files).filter((p) => /^(media|sounds)\//.test(p)).sort();
  const dialogueIds = Object.keys(doc.dialogues);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [editPath, setEditPath] = useState<string | null>(null);
  const [deletePath, setDeletePath] = useState<string | null>(null);
  const [draggingMedia, setDraggingMedia] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{ kind: "level" | "dialogue"; id: string } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  function startDrag(event: DragEvent<HTMLElement>, kind: "level" | "dialogue", id: string) {
    setDragging({ kind, id });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(`application/x-codequest-classic-${kind}`, id);
    event.dataTransfer.setData("text/plain", id);
  }

  function dropOn(event: DragEvent<HTMLElement>, kind: "level" | "dialogue", targetId: string) {
    event.preventDefault();
    const sourceId = dragging?.kind === kind ? dragging.id : event.dataTransfer.getData(`application/x-codequest-classic-${kind}`);
    if (sourceId) onDoc(kind === "level" ? reorderLevel(doc, sourceId, targetId) : reorderDialogue(doc, sourceId, targetId));
    setDragging(null);
    setDragOver(null);
  }

  function storeUploadedMedia(media: ClassicMediaUpload) {
    onDoc(addClassicMedia(doc, media));
  }

  return (
    <div className="classic-explorer">
      <div className="classic-explorer-section">
        <div className="classic-explorer-head">
          <strong>{tx("cx.classic.tab.course")}</strong>
        </div>
        <button type="button" className={`classic-explorer-item${ui.tab === "course" ? " is-active" : ""}`}
          onClick={() => onUi({ tab: "course" })}>
          {doc.course.title || doc.course.id}
        </button>
      </div>

      <div className="classic-explorer-section">
        <div className="classic-explorer-head">
          <strong>{tx("cx.classic.tab.levels")}</strong>
          <button type="button" className="button button-ghost button-small" data-testid="classic-add-level" onClick={() => {
            const next = addLevel(doc);
            const id = next.course.levelOrder.at(-1) ?? null;
            onDoc(next); onUi({ tab: "levels", levelId: id });
          }}>+</button>
        </div>
        {doc.course.levelOrder.map((id) => {
          const level = doc.levels[id];
          if (!level) return null;
          return <div key={id} className={`classic-explorer-row${ui.levelId === id ? " is-active" : ""}${dragging?.id === id ? " is-dragging" : ""}${dragOver === `level:${id}` ? " is-drag-over" : ""}`}
            onDragOver={(event) => { if (dragging?.kind === "level") { event.preventDefault(); setDragOver(`level:${id}`); } }}
            onDrop={(event) => dropOn(event, "level", id)}>
            <span className="classic-drag-handle" draggable role="button" tabIndex={0} aria-label={tx("cx.classic.dragReorder")} data-testid={`classic-drag-level-${id}`}
              onDragStart={(event) => startDrag(event, "level", id)} onDragEnd={() => { setDragging(null); setDragOver(null); }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                onDoc(moveLevel(doc, id, event.key === "ArrowUp" ? -1 : 1));
              }}><GripVertical size={13} aria-hidden="true" /></span>
            <button type="button" className="classic-explorer-item" data-testid={`classic-level-${id}`} onClick={() => onUi({ tab: "levels", levelId: id })}>
              {level.title || id}
            </button>
            <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeLevel")}
              onClick={() => { onDoc(removeLevel(doc, id)); if (ui.levelId === id) onUi({ levelId: doc.course.levelOrder.find((x) => x !== id) ?? null }); }}>×</button>
          </div>;
        })}
      </div>

      <div className="classic-explorer-section">
        <div className="classic-explorer-head">
          <strong>{tx("cx.classic.tab.dialogues")}</strong>
          <button type="button" className="button button-ghost button-small" data-testid="classic-add-dialogue" onClick={() => {
            const next = addDialogue(doc);
            const id = Object.keys(next.dialogues).at(-1) ?? null;
            onDoc(next); onUi({ tab: "dialogues", dialogueId: id, nodeId: null });
          }}>+</button>
        </div>
        {dialogueIds.map((id) => {
          const dialogue = doc.dialogues[id];
          return <div key={id} className={`classic-explorer-row${ui.dialogueId === id ? " is-active" : ""}${dragging?.id === id ? " is-dragging" : ""}${dragOver === `dialogue:${id}` ? " is-drag-over" : ""}`}
            onDragOver={(event) => { if (dragging?.kind === "dialogue") { event.preventDefault(); setDragOver(`dialogue:${id}`); } }}
            onDrop={(event) => dropOn(event, "dialogue", id)}>
            <span className="classic-drag-handle" draggable role="button" tabIndex={0} aria-label={tx("cx.classic.dragReorder")} data-testid={`classic-drag-dialogue-${id}`}
              onDragStart={(event) => startDrag(event, "dialogue", id)} onDragEnd={() => { setDragging(null); setDragOver(null); }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const index = dialogueIds.indexOf(id);
                const target = dialogueIds[index + (event.key === "ArrowUp" ? -1 : 1)];
                if (target) onDoc(reorderDialogue(doc, id, target));
              }}><GripVertical size={13} aria-hidden="true" /></span>
            <button type="button" className="classic-explorer-item" data-testid={`classic-dialogue-${id}`}
              onClick={() => onUi({ tab: "dialogues", dialogueId: id, nodeId: dialogue?.startNodeId ?? null })}>
              {dialogue?.title || id}
            </button>
            <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeDialogue")}
              onClick={() => { onDoc(removeDialogue(doc, id)); if (ui.dialogueId === id) onUi({ dialogueId: dialogueIds.find((x) => x !== id) ?? null, nodeId: null }); }}>×</button>
          </div>;
        })}
      </div>

      <div className="classic-explorer-section">
        <div className="classic-explorer-head">
          <strong>{tx("cx.panel.assets")}</strong>
          <button type="button" className="button button-ghost button-small" data-testid="classic-media-import"
            onClick={() => setUploadOpen(true)} title={tx("cx.classic.media.title")}>
            <Upload size={13} aria-hidden="true" />
          </button>
        </div>
        {mediaFiles.length === 0
          ? <p className="classic-explorer-empty">{tx("cx.asset.empty")}</p>
          : <ul className="classic-explorer-files">
              {mediaFiles.map((path) => {
                const content = doc.files[path];
                const image = /\.(?:png|jpe?g|webp|svg|gif)$/i.test(path) && content?.startsWith("data:image/");
                const mediaId = mediaIdForPath(path);
                return <li key={path} className={`classic-media-file${draggingMedia === path ? " is-dragging" : ""}`}
                  draggable title={tx("cx.asset.dragHint")}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(CLASSIC_MEDIA_DRAG_TYPE, mediaId);
                    event.dataTransfer.setData("text/plain", mediaId);
                    setDraggingMedia(path);
                  }}
                  onDragEnd={() => setDraggingMedia(null)}
                  data-testid={`classic-media-row-${path}`}>
                  <button type="button" className="classic-media-thumb" onClick={() => setPreviewPath(path)}
                    aria-label={tx("cx.asset.preview")} title={tx("cx.asset.preview")}>
                    {image ? <img src={content} alt="" loading="lazy" /> : <span className="classic-media-file-icon" aria-hidden="true">{path.startsWith("sounds/") ? <Music2 size={13} /> : <File size={13} />}</span>}
                  </button>
                  <button type="button" className="classic-media-name" onClick={() => setPreviewPath(path)} title={path}>
                    <code>{path}</code>
                  </button>
                  <span className="classic-media-file-actions">
                    <button type="button" className="icon-button classic-media-action" aria-label={tx("cx.asset.preview")}
                      title={tx("cx.asset.preview")} onClick={() => setPreviewPath(path)} data-testid={`classic-media-preview-${path}`}>
                      <Eye size={13} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-button classic-media-action" aria-label={tx("cx.asset.edit")}
                      title={tx("cx.asset.edit")} onClick={() => setEditPath(path)} data-testid={`classic-media-edit-${path}`}>
                      <Pencil size={13} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-button classic-media-action is-danger" aria-label={tx("cx.asset.delete")}
                      title={tx("cx.asset.delete")} onClick={() => setDeletePath(path)} data-testid={`classic-media-delete-${path}`}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </span>
                </li>;
              })}
            </ul>}
      </div>
      {uploadOpen && <ClassicMediaUploadDialog onClose={() => setUploadOpen(false)} onUploaded={storeUploadedMedia} />}
      {previewPath && doc.files[previewPath] !== undefined && <ClassicMediaPreviewDialog doc={doc} path={previewPath}
        onClose={() => setPreviewPath(null)}
        onRequestDelete={() => { const path = previewPath; setPreviewPath(null); setDeletePath(path); }} />}
      {editPath && doc.files[editPath] !== undefined && <ClassicMediaEditDialog doc={doc} path={editPath}
        onClose={() => setEditPath(null)} onSave={onDoc} />}
      {deletePath && <ClassicMediaDeleteDialog doc={doc} path={deletePath}
        onCancel={() => setDeletePath(null)}
        onConfirm={() => { onDoc(removeClassicMedia(doc, deletePath)); setDeletePath(null); }} />}
    </div>
  );
}
