import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import type { ClassicIssue } from "../classic/model";

export interface ClassicLogEntry {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

interface StatusBarProps {
  summary: { errors: number; warnings: number; infos: number };
  issues: ClassicIssue[];
  log: ClassicLogEntry[];
  issuesOpen: boolean;
  collapsed: boolean;
  onToggleIssues: () => void;
  onToggleCollapsed: () => void;
  onIssue: (issue: ClassicIssue) => void;
}

export function StatusBar({ summary, issues, log, issuesOpen, collapsed, onToggleIssues, onToggleCollapsed, onIssue }: StatusBarProps) {
  const { tx } = useEditorI18n();
  return (
    <footer className="editor-footer">
      {issuesOpen && <section className="issues-panel" aria-label={tx("cx.issues.title")}>
        <div className="section-heading"><h3>{tx("cx.issues.title")}</h3><button type="button" className="icon-button" onClick={onToggleIssues} aria-label={tx("cx.issues.close")}>×</button></div>
        {issues.length === 0 ? <p className="empty-state">{tx("cx.issues.empty")}</p> : (
          <ul className="issue-list">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`} className={`issue issue-${issue.severity}`}>
                <span className="issue-icon"><AlertTriangle size={13} aria-hidden="true" /></span>
                <div><strong>{issue.code}</strong><p>{issue.message}</p>{issue.hint && <p className="hint">{issue.hint}</p>}<small>{issue.path}{issue.jsonPath ? ` → ${issue.jsonPath}` : ""}</small></div>
                <button type="button" className="button button-ghost button-small" onClick={() => onIssue(issue)}>{tx("cx.issues.jump")}</button>
              </li>
            ))}
          </ul>
        )}
      </section>}
      {!collapsed && <section className="log-drawer" aria-label={tx("cx.status.log")}>
        <h3>{tx("cx.status.log")}</h3>
        <ul aria-live="polite">{log.slice(-8).map((entry) => <li key={entry.id} className={`log-${entry.kind}`}>{entry.text}</li>)}</ul>
      </section>}
      <div className="status-bar" data-testid="status-bar">
        <button type="button" className={`status-issues ${summary.errors ? "has-error" : ""}`} onClick={onToggleIssues} aria-expanded={issuesOpen} aria-live="polite">
          {summary.errors + summary.warnings === 0 ? tx("cx.status.noIssues") : tx("cx.status.issues", { errors: summary.errors, warnings: summary.warnings })}
        </button>
        <span className="status-local">{tx("cx.status.localOnly")}</span>
        <button type="button" className="icon-button" onClick={onToggleCollapsed} aria-label={tx("cx.status.collapseLog")}>
          {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      </div>
    </footer>
  );
}
