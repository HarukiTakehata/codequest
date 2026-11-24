import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { describeEditorError, publishClassicPack } from "../../api";
import { useEditorI18n } from "../../i18n/editorStrings";
import { serializeClassic } from "../../classic/serialize";
import type { ClassicDocument } from "../../classic/model";
import { SectionHelp } from "../SectionHelp";

interface ClassicPublishDialogProps {
  doc: ClassicDocument;
  errors: number;
  onClose: () => void;
}

export function ClassicPublishDialog({ doc, errors, onClose }: ClassicPublishDialogProps) {
  const { tx } = useEditorI18n();
  const [phase, setPhase] = useState<"idle" | "busy" | "success" | "error">("idle");
  const [result, setResult] = useState<{ slug: string; version: number } | null>(null);
  const [error, setError] = useState("");

  function start() {
    if (errors > 0) return;
    setPhase("busy");
    setError("");
    const controller = new AbortController();
    publishClassicPack(serializeClassic(doc), { signal: controller.signal }).then((response) => {
      setResult({ slug: response.course.slug, version: response.course.version });
      setPhase("success");
    }).catch((cause: unknown) => {
      setError(describeEditorError(cause));
      setPhase("error");
    });
  }

  return (
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="wizard publish-dialog" role="dialog" aria-modal="true" aria-label={tx("cx.classic.publish.title")} data-testid="classic-publish-dialog">
        <div className="section-heading">
          <h2>{tx("cx.classic.publish.title")}</h2>
          <SectionHelp anchor="classic" section={tx("cx.classic.publish.title")} />
          <button type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.classic.publish.close")}>×</button>
        </div>
        <p>{tx("cx.classic.publish.intro")}</p>
        <p className="publish-hint">{tx("cx.classic.publish.hint")}</p>
        <p data-testid="classic-publish-version">{tx("cx.classic.field.version")}: <code>{doc.course.version}</code></p>
        {errors > 0 && <p className="notice notice-error" data-testid="classic-publish-errors">{tx("cx.classic.notice.invalid", { count: errors })}</p>}
        {phase === "busy" && <p role="status">{tx("cx.classic.publish.publishing")}</p>}
        {phase === "success" && result && <div data-testid="classic-publish-success">
          <CheckCircle2 size={20} aria-hidden="true" />
          <p>{tx("cx.classic.publish.success", { slug: result.slug, version: result.version })}</p>
        </div>}
        {phase === "error" && <p className="notice notice-error" role="alert" data-testid="classic-publish-error">
          <AlertTriangle size={14} aria-hidden="true" />{tx("cx.classic.publish.error", { message: error })}
        </p>}
        <div className="publish-actions">
          <button type="button" className="button button-primary" data-testid="classic-publish-start" disabled={errors > 0 || phase === "busy"} onClick={start}>{tx("cx.classic.publish.start")}</button>
          <button type="button" className="button button-outline" data-testid="classic-publish-close" onClick={onClose}>{tx("cx.classic.publish.close")}</button>
        </div>
      </section>
    </div>
  );
}
