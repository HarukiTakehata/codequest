import { useRef, type ChangeEvent } from "react";
import { BookOpen, Download, HelpCircle, Play, PlayCircle, Upload } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import type { ProjectJson } from "../model/types";
import type { SaveState as UiSaveState } from "../state/workspace";
import { ThemeToggle } from "../theme/ThemeToggle";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { SectionHelp } from "./SectionHelp";

interface TopBarProps {
  project: ProjectJson;
  saveState: UiSaveState;
  errors: number;
  warnings: number;
  onValidate: () => void;
  onPreview: () => void;
  onRunPreview: () => void;
  onCourses: () => void;
  onPublish: () => void;
  onHelp: () => void;
  onNewCourse: () => void;
  onReset: () => void;
  onRetrySave: () => void;
  onImport: (file: File) => void;
  onExport: () => void;
}

const SAVE_KEYS = {
  unsaved: "cx.save.unsaved", saving: "cx.save.saving", saved: "cx.save.saved", failed: "cx.save.failed",
} as const;

export function TopBar({ project, saveState, errors, warnings, onValidate, onPreview, onRunPreview, onCourses, onPublish, onHelp, onNewCourse, onReset, onRetrySave, onImport, onExport }: TopBarProps) {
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
          <p className="brand-subtitle">{tx("cx.top.course")}: {project.title}</p>
        </div>
      </div>
      <div className="header-actions">
        <button type="button" className={`save-state is-${saveState}`} onClick={saveState === "failed" ? onRetrySave : undefined} role="status" aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          {tx(SAVE_KEYS[saveState])}
        </button>
        <span className="header-count" aria-label={`${errors} errors, ${warnings} warnings`}>{errors} / {warnings}</span>
        <button type="button" className="button button-outline button-small" onClick={onValidate} data-testid="validate">{tx("cx.top.validate")}</button>
        <button type="button" className="button button-outline button-small" onClick={onPreview} data-testid="preview"><Play size={14} aria-hidden="true" />{tx("cx.top.preview")}</button>
        <button type="button" className="button button-primary button-small" onClick={onRunPreview} data-testid="run-preview"
          title={`${tx("cx.top.runPreview")} · ${tx("cx.run.localOnly")} · Ctrl/Cmd+Enter`} aria-keyshortcuts="Control+Enter"><PlayCircle size={14} aria-hidden="true" />{tx("cx.top.runPreview")}</button>
        <button type="button" className="button button-outline button-small" onClick={onCourses} data-testid="course-list"><BookOpen size={14} aria-hidden="true" />{tx("cx.top.courses")}</button>
        <button type="button" className="button button-primary button-small" onClick={onPublish} data-testid="publish">{tx("cx.top.publish")}</button>
        <div className="header-more">
          <button type="button" className="icon-button" onClick={onNewCourse} title={tx("cx.top.newCourse")} aria-label={tx("cx.top.newCourse")} data-testid="new-course">＋</button>
          <button type="button" className="icon-button" onClick={onReset} title={tx("cx.top.reset")} aria-label={tx("cx.top.reset")}>↺</button>
          <SectionHelp anchor="editor" section={tx("cx.help.editorGuide")} showLabel />
          <button type="button" className="icon-button" onClick={onHelp} title={tx("cx.top.help")} aria-label={tx("cx.top.help")} data-testid="help"><HelpCircle size={17} /></button>
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
        <input ref={fileRef} className="sr-only" type="file" accept="application/json,.json,text/xml,.tmx,.tsx" onChange={changed} tabIndex={-1} data-testid="import-input" />
        <button type="button" className="button button-ghost button-small" onClick={() => fileRef.current?.click()} data-testid="import-map" title={t("editor.actions.import")} aria-label={t("editor.actions.import")}><Upload size={14} aria-hidden="true" /></button>
        <button type="button" className="button button-ghost button-small" onClick={onExport} data-testid="export-map" title={tx("cx.notice.exported")}><Download size={14} aria-hidden="true" /></button>
      </div>
    </header>
  );
}
