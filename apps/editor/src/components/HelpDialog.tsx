import { useEffect, useRef } from "react";
import { useEditorI18n } from "../i18n/editorStrings";
import { toolShortcutLine } from "./toolMeta";

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const { tx, locale } = useEditorI18n();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const handler = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);
  return (
    <div className="wizard-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="help-dialog" role="dialog" aria-modal="true" aria-label={tx("cx.help.title")}>
        <div className="section-heading"><h2>{tx("cx.help.title")}</h2><button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label={tx("cx.help.close")}>×</button></div>
        <p>{toolShortcutLine(locale)}</p>
        <p>{tx("cx.help.editing")}</p>
        <p data-testid="help-preview">{tx("cx.help.preview")}</p>
      </section>
    </div>
  );
}
