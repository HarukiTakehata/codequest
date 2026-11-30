import { MarkdownContent } from "@codequest/markdown-ui";
import { useEditorI18n } from "../../i18n/editorStrings";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

export function ClassicTeacherContent({ value, onChange }: Props) {
  const { tx } = useEditorI18n();

  return (
    <section className="classic-teacher-content" data-testid="classic-teacher-content">
      <div className="classic-teacher-content-head">
        <h4>{tx("cx.classic.teacherContent")}</h4>
        <span>Markdown</span>
      </div>
      <div className="classic-teacher-content-grid">
        <textarea
          className="classic-teacher-content-input"
          data-testid="classic-teacher-content-input"
          aria-label={tx("cx.classic.teacherContent")}
          placeholder={tx("cx.classic.teacherContentPlaceholder")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
        />
        <MarkdownContent
          source={value}
          className="classic-teacher-content-preview"
          data-testid="classic-teacher-content-preview"
          aria-label={tx("cx.classic.teacherContentPreview")}
          data-empty={!value.trim()}
          data-placeholder={tx("cx.classic.teacherContentPreviewEmpty")}
        />
      </div>
      <p className="classic-teacher-content-hint">{tx("cx.classic.teacherContentHint")}</p>
    </section>
  );
}
