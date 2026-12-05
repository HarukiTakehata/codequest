import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Upload } from "lucide-react";
import { describeEditorError, editorApi, type MediaLicenseInput } from "../../api";
import { LICENSE_NAMES, licenseDisplayName } from "../../../../../src/lib/course-format";
import type { ClassicMediaUpload } from "../../classic/media";
import { useEditorI18n } from "../../i18n/editorStrings";

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", gif: "image/gif", ogg: "audio/ogg", mp3: "audio/mpeg",
  wav: "audio/wav", woff2: "font/woff2",
};
const MAX_MEDIA_BYTES = 2 * 1024 * 1024;

function safeMediaId(name: string): string {
  return name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9._/-]+/g, "-").replace(/^-+|-+$/g, "");
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

interface Props {
  onClose: () => void;
  onUploaded: (media: ClassicMediaUpload) => void;
}

export function ClassicMediaUploadDialog({ onClose, onUploaded }: Props) {
  const { tx } = useEditorI18n();
  const [file, setFile] = useState<File | null>(null);
  const [mediaId, setMediaId] = useState("");
  const [licenseMode, setLicenseMode] = useState<"none" | "declare">("none");
  const [license, setLicense] = useState<string>(LICENSE_NAMES[0]);
  const [customLicense, setCustomLicense] = useState("");
  const [author, setAuthor] = useState("");
  const [source, setSource] = useState("");
  const [evidence, setEvidence] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function upload(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const extension = file?.name.split(".").at(-1)?.toLowerCase() ?? "";
    const mime = MIME_BY_EXTENSION[extension];
    const normalizedId = safeMediaId(mediaId.trim());
    const declared = licenseMode === "declare";
    const licenseName = declared ? (license === "custom" ? customLicense.trim() : license) : "ARR";
    if (!file || !mime) { setError(tx("cx.asset.uploadFailed", { message: tx("cx.asset.badExtension") })); return; }
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(normalizedId) || normalizedId.split("/").includes("..")) {
      setError(tx("cx.asset.uploadFailed", { message: tx("cx.asset.badMediaId") })); return;
    }
    if (file.size === 0 || file.size > MAX_MEDIA_BYTES) {
      setError(tx("cx.asset.uploadFailed", { message: tx("cx.asset.badSize") })); return;
    }
    if (!licenseName || (declared && (!author.trim() || !source.trim()))) return;

    const licenseInput: MediaLicenseInput = {
      asset: normalizedId,
      license: licenseName,
      author: declared ? author.trim() : "未声明",
      source: declared ? source.trim() : "未声明",
      ...(declared && evidence.trim() ? { evidence: evidence.trim() } : {}),
    };
    setUploading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const bytesBase64 = base64FromBytes(bytes);
      await editorApi.uploadMedia({ name: `upload.${extension}`, mime, bytesBase64, license: licenseInput });
      const directory = mime.startsWith("audio/") ? "sounds" : "media";
      onUploaded({
        mediaId: normalizedId,
        path: `${directory}/${normalizedId}.${extension}`,
        dataUrl: `data:${mime};base64,${bytesBase64}`,
        license: licenseInput,
      });
      setSuccess(tx("cx.asset.uploadSuccess", { id: normalizedId }));
      setFile(null);
      setMediaId("");
      setLicenseMode("none");
      setCustomLicense("");
      setAuthor("");
      setSource("");
      setEvidence("");
    } catch (cause) {
      setError(tx("cx.asset.uploadFailed", { message: describeEditorError(cause) }));
    } finally {
      setUploading(false);
    }
  }

  return createPortal(
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="wizard publish-dialog" role="dialog" aria-modal="true" aria-label={tx("cx.classic.media.title")} data-testid="classic-media-upload-dialog">
        <div className="section-heading">
          <h2>{tx("cx.classic.media.title")}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.classic.publish.close")}>×</button>
        </div>
        <p className="publish-hint">{tx("cx.classic.media.hint")}</p>
        <form className="media-upload" onSubmit={(event) => void upload(event)} data-testid="classic-media-upload-form">
          <label className="upload-field">
            <span>{tx("cx.asset.uploadFile")}</span>
            <input className="field" type="file" accept=".png,.jpg,.jpeg,.webp,.svg,.gif,.ogg,.mp3,.wav,.woff2" data-testid="classic-media-file"
              onChange={(event) => {
                const next = event.target.files?.[0] ?? null;
                setFile(next);
                if (next && !mediaId) setMediaId(safeMediaId(next.name));
              }} required />
          </label>
          <label className="upload-field">
            <span>{tx("cx.asset.mediaId")}</span>
            <input className="field" value={mediaId} onChange={(event) => setMediaId(event.target.value)} data-testid="classic-media-id"
              pattern={"[A-Za-z0-9][A-Za-z0-9._\\/\\-]*"} required />
          </label>
          <section className="classic-media-license-block">
            <label className="upload-field">
              <span>{tx("cx.classic.media.licenseMode")}</span>
              <select className="field" value={licenseMode} onChange={(event) => setLicenseMode(event.target.value as "none" | "declare")} data-testid="classic-media-license-mode">
                <option value="none">{tx("cx.classic.media.licenseNone")}</option>
                <option value="declare">{tx("cx.classic.media.licenseDeclare")}</option>
              </select>
            </label>
            {licenseMode === "declare" && <>
              <label className="upload-field">
                <span>{tx("cx.asset.licenseName")}</span>
                <select className="field" value={license} onChange={(event) => setLicense(event.target.value)} data-testid="classic-media-license">
                  {LICENSE_NAMES.map((item) => <option key={item} value={item}>{licenseDisplayName(item)}</option>)}
                  <option value="custom">{tx("cx.asset.customLicense")}</option>
                </select>
              </label>
              {license === "custom" && <label className="upload-field">
                <span>{tx("cx.asset.licenseName")}</span>
                <input className="field" value={customLicense} onChange={(event) => setCustomLicense(event.target.value)} data-testid="classic-media-license-custom" required />
              </label>}
              <label className="upload-field">
                <span>{tx("cx.asset.author")}</span>
                <input className="field" value={author} onChange={(event) => setAuthor(event.target.value)} data-testid="classic-media-author" required />
              </label>
              <label className="upload-field">
                <span>{tx("cx.asset.source")}</span>
                <input className="field" value={source} onChange={(event) => setSource(event.target.value)} data-testid="classic-media-source" required />
              </label>
              <label className="upload-field">
                <span>{tx("cx.asset.evidence")}</span>
                <input className="field" value={evidence} onChange={(event) => setEvidence(event.target.value)} data-testid="classic-media-evidence" />
                <small>{tx("cx.asset.evidenceHint")}</small>
              </label>
            </>}
          </section>
          {error && <p className="notice notice-error" role="alert" data-testid="classic-media-upload-error">{error}</p>}
          {success && <p className="notice notice-success" role="status" data-testid="classic-media-upload-success">{success}</p>}
          <div className="publish-actions">
            <button type="submit" className="button button-primary button-small" disabled={uploading || !file} data-testid="classic-media-upload-submit">
              <Upload size={14} aria-hidden="true" />{uploading ? tx("cx.asset.uploading") : tx("cx.asset.upload")}
            </button>
            <button type="button" className="button button-outline button-small" onClick={onClose}>{tx("cx.classic.publish.close")}</button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
