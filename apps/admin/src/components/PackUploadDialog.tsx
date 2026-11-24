import { useRef, useState, type DragEvent } from "react";
import { Braces, CheckCircle2, FileJson, FileUp, UploadCloud } from "lucide-react";
import { useI18n } from "@codequest/i18n";
import { api, LocalizedError, type AdminCourse, type CoursePack } from "../api";
import { parseCoursePack, type CoursePackMetadata } from "../lib/course-pack";
import { formatBytes } from "../lib/format";
import { Button, InlineFieldError, Modal } from "./ui";

export function PackUploadDialog({ open, onClose, onUploaded }: {
  open: boolean;
  onClose: () => void;
  onUploaded: (course: AdminCourse) => void;
}) {
  const { t, locale } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"file" | "paste">("file");
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [pack, setPack] = useState<CoursePack | null>(null);
  const [metadata, setMetadata] = useState<CoursePackMetadata | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setMode("file");
    setText("");
    setFilename("");
    setPack(null);
    setMetadata(null);
    setError(null);
    setDragging(false);
    if (fileInput.current) fileInput.current.value = "";
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const validate = (value: string, name: string) => {
    setError(null);
    try {
      const result = parseCoursePack(value);
      setPack(result.pack);
      setMetadata(result.metadata);
      setFilename(name);
    } catch (reason) {
      setPack(null);
      setMetadata(null);
      setError(reason);
    }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const value = await file.text();
      setText(value);
      validate(value, file.name);
    } catch {
      setError(new LocalizedError("pack.readError"));
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length !== 1) {
      setError(new LocalizedError("pack.oneFile"));
      return;
    }
    void loadFile(event.dataTransfer.files[0]);
  };

  const upload = async () => {
    if (!pack) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.uploadCourse(pack);
      onUploaded(result.course);
      reset();
      onClose();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  };

  const bytes = pack ? new TextEncoder().encode(JSON.stringify(pack)).length : 0;

  return (
    <Modal
      open={open}
      onClose={close}
      title={t("pack.title")}
      description={t("coursePack.description")}
      footer={<><Button variant="ghost" onClick={close} disabled={busy}>{t("common.cancel")}</Button><Button onClick={() => void upload()} loading={busy} disabled={!pack}><UploadCloud size={16} />{t("pack.validateUpload")}</Button></>}
    >
      <div className="segmented-control" aria-label={t("pack.method")}>
        <button type="button" className={mode === "file" ? "is-active" : ""} onClick={() => setMode("file")} aria-pressed={mode === "file"}><FileUp size={16} />{t("pack.file")}</button>
        <button type="button" className={mode === "paste" ? "is-active" : ""} onClick={() => setMode("paste")} aria-pressed={mode === "paste"}><Braces size={16} />{t("pack.paste")}</button>
      </div>
      {mode === "file" ? (
        <div className={`dropzone compact-dropzone ${dragging ? "is-dragging" : ""}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <span className="dropzone-icon"><FileJson size={26} /></span><h3>{filename || t("pack.dropTitle")}</h3><p>{t("coursePack.dropDescription")}</p>
          <Button variant="outline" size="small" onClick={() => fileInput.current?.click()}>{t("pack.chooseFile")}</Button>
          <input ref={fileInput} className="sr-only" type="file" accept=".json,application/json" aria-label={t("pack.fileInputLabel")} onChange={(event) => void loadFile(event.target.files?.[0])} />
        </div>
      ) : (
        <label htmlFor="course-pack-json">{t("pack.jsonLabel")}
          <textarea id="course-pack-json" className="field json-textarea" value={text} onChange={(event) => { setText(event.target.value); setPack(null); setMetadata(null); setFilename(""); setError(null); }} onBlur={() => { if (text.trim()) validate(text, t("pack.pastedFilename")); }} placeholder={t("coursePack.placeholder")} rows={10} spellCheck={false} autoComplete="off" />
        </label>
      )}
      {pack && metadata && (
        <div className="pack-summary" role="status">
          <CheckCircle2 size={19} /><div><strong>{metadata.title || filename || t("pack.ready")}</strong><p>{metadata.slug ? `${t("pack.slug", { slug: metadata.slug })} · ` : ""}{t("pack.meta", { version: metadata.version, langs: metadata.langs.join("/"), difficulty: metadata.difficulty })} · {t("pack.fileCount", { count: Object.keys(pack).length })} · {formatBytes(bytes, locale)}</p></div>
        </div>
      )}
      <div className="notice notice-info"><FileJson size={17} /><span>{t("coursePack.clientValidation")}</span></div>
      <InlineFieldError>{error}</InlineFieldError>
    </Modal>
  );
}
