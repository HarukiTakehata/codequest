import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { File, Music2, Trash2 } from "lucide-react";
import { licenseDisplayName } from "../../../../../src/lib/course-format";
import type { ClassicDocument } from "../../classic/model";
import {
  classicMediaLicense, classicMediaSize, mediaIdForPath,
} from "../../classic/media";
import { useEditorI18n } from "../../i18n/editorStrings";

interface Props {
  doc: ClassicDocument;
  path: string;
  onClose: () => void;
  onRequestDelete: () => void;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

const FONT_EXTENSION = /\.(?:woff2?|ttf)$/i;
const AUDIO_EXTENSION = /\.(?:mp3|ogg|wav|m4a|webm)$/i;

export function ClassicMediaPreviewDialog({ doc, path, onClose, onRequestDelete }: Props) {
  const { tx } = useEditorI18n();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dataUrl = doc.files[path] ?? "";
  const mediaId = mediaIdForPath(path);
  const license = classicMediaLicense(doc, path);
  const size = classicMediaSize(dataUrl);
  const image = /^data:image\//i.test(dataUrl) || /\.(?:png|jpe?g|webp|svg|gif)$/i.test(path);
  const audio = /^data:audio\//i.test(dataUrl) || AUDIO_EXTENSION.test(path);
  const font = FONT_EXTENSION.test(path) || /^data:(?:font|application\/font)/i.test(dataUrl);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="wizard publish-dialog classic-media-preview-dialog" role="dialog" aria-modal="true"
        aria-labelledby="classic-media-preview-title" data-testid="classic-media-preview-dialog">
        <div className="section-heading">
          <h2 id="classic-media-preview-title">{tx("cx.asset.previewTitle")}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.asset.close")} data-testid="classic-media-preview-close">×</button>
        </div>

        <div className="classic-media-preview-body">
          {image && <img className="classic-media-preview-image" src={dataUrl} alt={tx("cx.asset.previewImage", { path })} data-testid="classic-media-preview-image" />}
          {!image && audio && <div className="classic-media-preview-audio">
            <Music2 size={18} aria-hidden="true" />
            <audio controls preload="metadata" src={dataUrl} data-testid="classic-media-preview-audio" />
          </div>}
          {!image && !audio && font && <>
            <style>{`@font-face{font-family:"CQMediaPreview";src:url("${dataUrl}");}`}</style>
            <p className="classic-media-preview-font" style={{ fontFamily: "CQMediaPreview" }} data-testid="classic-media-preview-font">
              {tx("cx.asset.fontSample")}
            </p>
          </>}
          {!image && !audio && !font && <p className="classic-media-preview-generic">
            <File size={18} aria-hidden="true" />{tx("cx.asset.previewUnsupported")}
          </p>}

          <dl className="classic-media-meta">
            <dt>{tx("cx.asset.path")}</dt>
            <dd><code>{path}</code></dd>
            <dt>{tx("cx.asset.mediaId")}</dt>
            <dd><code>{mediaId}</code></dd>
            <dt>{tx("cx.asset.size")}</dt>
            <dd>{humanSize(size)}</dd>
            <dt>{tx("cx.asset.licenseName")}</dt>
            <dd>{license
              ? <>
                  <strong>{licenseDisplayName(license.license)}</strong>
                  <span className="classic-media-license-author">{tx("cx.asset.licenseBy", { author: license.author })}</span>
                  <span className="classic-media-license-source">{license.source}</span>
                  {license.evidence && <span className="classic-media-license-source">{license.evidence}</span>}
                </>
              : tx("cx.asset.licenseMissing")}</dd>
          </dl>
        </div>

        <div className="publish-actions">
          <button type="button" className="button button-outline button-small" onClick={onRequestDelete} data-testid="classic-media-preview-delete">
            <Trash2 size={14} aria-hidden="true" />{tx("cx.asset.delete")}
          </button>
          <button ref={closeRef} type="button" className="button button-primary button-small" onClick={onClose} data-testid="classic-media-preview-close-button">
            {tx("cx.asset.close")}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
