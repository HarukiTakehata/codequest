import { useEditorI18n } from "../../i18n/editorStrings";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

/**
 * 关卡文档编辑器。内容写入 level.teacherContent，随课程包发布；
 * 渲染结果由内嵌的学员播放器展示，编辑器内不再重复预览。
 */
export function ClassicTeacherContent({ value, onChange }: Props) {
  const { tx } = useEditorI18n();

  return (
    <section className="classic-teacher-content" data-testid="classic-teacher-content">
      <div className="classic-teacher-content-head">
        <h4>{tx("cx.classic.teacherContent")}</h4>
        <span>Markdown</span>
      </div>
      <textarea
        className="classic-teacher-content-input"
        data-testid="classic-teacher-content-input"
        aria-label={tx("cx.classic.teacherContent")}
        placeholder={tx("cx.classic.teacherContentPlaceholder")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
      />
      <p className="classic-teacher-content-hint">{tx("cx.classic.teacherContentHint")}</p>
    </section>
  );
}
