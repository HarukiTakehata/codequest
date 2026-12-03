/** Iframe host for the real learner RPGJS view. Reads the current draft; never writes it back. */
import { useEditorI18n } from "../i18n/editorStrings";
import type { EditorBundle } from "../model/types";
import { RpgjsPreview } from "../components/RpgjsPreview";
import { SectionHelp } from "../components/SectionHelp";

export interface PreviewOverlayProps {
  bundle: EditorBundle;
  images: Record<string, HTMLImageElement | undefined>;
  onClose: () => void;
}

export function PreviewOverlay({ bundle, images, onClose }: PreviewOverlayProps) {
  const { tx } = useEditorI18n();
  return (
    <div className="run-preview-backdrop" role="dialog" aria-modal="true" aria-label={tx("cx.run.title")} data-testid="run-preview-overlay">
      <section className="run-preview-modal rpgjs-preview-modal">
        <header className="run-preview-header">
          <h2>{tx("cx.run.title")}</h2>
          <span className="preview-local-badge" data-testid="preview-local-badge">{tx("cx.run.localOnly")}</span>
          <SectionHelp anchor="editor-preview" section={tx("cx.run.title")} />
          <button type="button" className="icon-button" data-testid="preview-close" aria-label={tx("cx.help.close")} onClick={onClose}>×</button>
        </header>
        <p className="preview-help" data-testid="preview-help">{tx("cx.help.preview")}</p>
        <RpgjsPreview bundle={bundle} images={images} />
      </section>
    </div>
  );
}
