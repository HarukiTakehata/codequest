import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "lucide-react";
import { LICENSE_NAMES, licenseDisplayName } from "../../../../../src/lib/course-format";
import {
  classicMediaEditIssue, classicMediaLicense, editClassicMedia, mediaIdForPath, type ClassicMediaEdit,
} from "../../classic/media";
import type { ClassicDocument } from "../../classic/model";
import { useEditorI18n } from "../../i18n/editorStrings";

interface Props {
  doc: ClassicDocument;
  path: string;
  onClose: () => void;
  onSave: (next: ClassicDocument) => void;
}

export function ClassicMediaEditDialog({ doc, path, onClose, onSave }: Props) {
  const { tx } = useEditorI18n();
  const license = classicMediaLicense(doc, path);
  const knownLicense = license ? (LICENSE_NAMES as readonly string[]).includes(license.license) : true;
  const [mediaId, setMediaId] = useState(mediaIdForPath(path));
  const [licenseName, setLicenseName] = useState(knownLicense ? license?.license ?? "ARR" : "custom");
  const [customLicense, setCustomLicense] = useState(knownLicense ? "" : license?.license ?? "");
  const [author, setAuthor] = useState(license?.author ?? "");
  const [source, setSource] = useState(license?.source ?? "");
  const [evidence, setEvidence] = useState(license?.evidence ?? "");
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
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

  function save() {
    const issue = classicMediaEditIssue(doc, path, mediaId);
    if (issue) {
      setError(tx(issue === "conflict" ? "cx.asset.idConflict" : "cx.asset.invalidId"));
      return;
    }
    const name = licenseName === "custom" ? customLicense.trim() : licenseName;
    if (!name) {
      setError(tx("cx.asset.licenseRequired"));
      return;
    }
    if (!(LICENSE_NAMES as readonly string[]).includes(name) && !evidence.trim()) {
      setError(tx("cx.asset.customEvidenceRequired"));
      return;
    }
    const input: ClassicMediaEdit = {
      mediaId: mediaId.trim(),
      license: name,
      author: author.trim() || tx("cx.asset.unstated"),
      source: source.trim() || tx("cx.asset.unstated"),
      ...(evidence.trim() ? { evidence: evidence.trim() } : {}),
    };
    onSave(editClassicMedia(doc, path, input));
    onClose();
  }

  return createPortal(
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="wizard publish-dialog classic-media-edit-dialog" role="dialog" aria-modal="true"
        aria-labelledby="classic-media-edit-title" data-testid="classic-media-edit-dialog">
        <div className="section-heading">
          <h2 id="classic-media-edit-title"><Pencil size={15} aria-hidden="true" />{tx("cx.asset.editTitle")}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.asset.close")}>×</button>
        </div>
        <div className="media-upload">
          <label className="upload-field">
            <span>{tx("cx.asset.mediaId")}</span>
            <input className="field" value={mediaId} onChange={(event) => setMediaId(event.target.value)}
              data-testid="classic-media-edit-id" autoComplete="off" />
            <small>{tx("cx.asset.renameHint")}</small>
          </label>
          <label className="upload-field">
            <span>{tx("cx.asset.licenseName")}</span>
            <select className="field" value={licenseName} onChange={(event) => setLicenseName(event.target.value)} data-testid="classic-media-edit-license">
              {LICENSE_NAMES.map((item) => <option key={item} value={item}>{licenseDisplayName(item)}</option>)}
              <option value="custom">{tx("cx.asset.customLicense")}</option>
            </select>
          </label>
          {licenseName === "custom" && <label className="upload-field">
            <span>{tx("cx.asset.licenseName")}</span>
            <input className="field" value={customLicense} onChange={(event) => setCustomLicense(event.target.value)}
              data-testid="classic-media-edit-license-custom" autoComplete="off" />
          </label>}
          <label className="upload-field">
            <span>{tx("cx.asset.author")}</span>
            <input className="field" value={author} onChange={(event) => setAuthor(event.target.value)}
              data-testid="classic-media-edit-author" autoComplete="off" />
          </label>
          <label className="upload-field">
            <span>{tx("cx.asset.source")}</span>
            <input className="field" value={source} onChange={(event) => setSource(event.target.value)}
              data-testid="classic-media-edit-source" autoComplete="off" />
          </label>
          <label className="upload-field">
            <span>{tx("cx.asset.evidence")}</span>
            <input className="field" value={evidence} onChange={(event) => setEvidence(event.target.value)}
              data-testid="classic-media-edit-evidence" autoComplete="off" />
            <small>{tx("cx.asset.evidenceHint")}</small>
          </label>
          {error && <p className="notice notice-error" role="alert" data-testid="classic-media-edit-error">{error}</p>}
        </div>
        <div className="publish-actions">
          <button ref={cancelRef} type="button" className="button button-outline button-small" onClick={onClose} data-testid="classic-media-edit-cancel">
            {tx("cx.wizard.cancel")}
          </button>
          <button type="button" className="button button-primary button-small" onClick={save} data-testid="classic-media-edit-save">
            {tx("cx.asset.save")}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
