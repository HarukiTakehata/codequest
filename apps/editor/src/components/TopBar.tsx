import { useRef, type ChangeEvent } from "react";
import { BookOpen, Download, Upload } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import type { ClassicSaveState } from "../classic/model";
import { ThemeToggle } from "../theme/ThemeToggle";
import { LanguageSwitcher } from "./LanguageSwitcher";

interface TopBarProps {
  title: string;
  saveState: ClassicSaveState;
  errors: number;
  warnings: number;
  onValidate: () => void;
  onCourses: () => void;
  onPublish: () => void;
  onNewCourse: () => void;
  onReset: () => void;
  onRetrySave: () => void;
  onImport: (file: File) => void;
  onExport: () => void;
}

const SAVE_KEYS = {
  unsaved: "cx.save.unsaved", saving: "cx.save.saving", saved: "cx.save.saved", failed: "cx.save.failed",
} as const;

export function TopBar({ title, saveState, errors, warnings, onValidate, onCourses, onPublish, onNewCourse, onReset, onRetrySave, onImport, onExport }: TopBarProps) {
  const { t, tx } = useEditorI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  function changed(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onImport(file);
  }
  return (
    <header className="editor-header">
      <div className="brand-block">
        <div className="brand-mark" aria-hidden="true">CQ</div>
        <div>
          <div className="brand-title-row">
            <h1>{t("editor.app.title")}</h1>
            <span className="version-badge">v1</span>
          </div>
          <p className="brand-subtitle">{tx("cx.top.course")}: {title}</p>
        </div>
      </div>
      <div className="header-actions">
        <button type="button" className={`save-state is-${saveState}`} onClick={saveState === "failed" ? onRetrySave : undefined} role="status" aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          {tx(SAVE_KEYS[saveState])}
        </button>
        <span className="header-count" aria-label={`${errors} errors, ${warnings} warnings`}>{errors} / {warnings}</span>
        <button type="button" className="button button-outline button-small" onClick={onValidate} data-testid="validate">{tx("cx.top.validate")}</button>
        <button type="button" className="button button-outline button-small" onClick={onCourses} data-testid="course-list"><BookOpen size={14} aria-hidden="true" />{tx("cx.top.courses")}</button>
        <button type="button" className="button button-primary button-small" onClick={onPublish} data-testid="publish">{tx("cx.top.publish")}</button>
        <div className="header-more">
          <button type="button" className="icon-button" onClick={onNewCourse} title={tx("cx.top.newCourse")} aria-label={tx("cx.top.newCourse")} data-testid="new-course">＋</button>
          <button type="button" className="icon-button" onClick={onReset} title={tx("cx.top.reset")} aria-label={tx("cx.top.reset")} data-testid="reset-course">↺</button>
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
        <input ref={fileRef} className="sr-only" type="file" accept="application/json,.json,.classic.json" onChange={changed} tabIndex={-1} data-testid="import-input" />
        <button type="button" className="button button-ghost button-small" onClick={() => fileRef.current?.click()} data-testid="import-classic" title={t("editor.actions.import")} aria-label={t("editor.actions.import")}><Upload size={14} aria-hidden="true" /></button>
        <button type="button" className="button button-ghost button-small" onClick={onExport} data-testid="export-classic" title={t("editor.actions.export")} aria-label={t("editor.actions.export")}><Download size={14} aria-hidden="true" /></button>
      </div>
    </header>
  );
}
