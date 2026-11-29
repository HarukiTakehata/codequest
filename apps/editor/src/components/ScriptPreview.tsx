import { scriptPreview } from "../model/event-blocks";
import type { EventFile } from "../model/types";
import { useEditorI18n } from "../i18n/editorStrings";

export function ScriptPreview({ event }: { event: EventFile }) {
  const { tx, locale } = useEditorI18n();
  const lines = scriptPreview(event, locale);
  return (
    <section className="script-preview" aria-label={tx("cx.script.title")}>
      <h4>{tx("cx.script.title")}</h4>
      {event.blocks.length === 0 ? <p className="empty-state">{tx("cx.script.empty")}</p> : (
        <ol className="script-lines">
          {lines.map((line, index) => (
            <li key={`${index}-${line.text}`} style={{ paddingLeft: `${line.depth * 12}px` }}>{line.text}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
