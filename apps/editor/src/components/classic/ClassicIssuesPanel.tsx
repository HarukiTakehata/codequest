import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { ValidationIssue } from "../../model/types";
import { useEditorI18n } from "../../i18n/editorStrings";
import { PanelSection } from "./Fields";

interface Props {
  issues: ValidationIssue[];
}

export function ClassicIssuesPanel({ issues }: Props) {
  const { tx } = useEditorI18n();

  return (
    <PanelSection title={tx("cx.classic.tab.issues")} testId="classic-issues-panel">
      {issues.length === 0 ? (
        <div className="classic-issues-empty" data-testid="classic-issues-empty">
          <CheckCircle2 size={20} aria-hidden="true" />
          <p>{tx("cx.classic.issues.empty")}</p>
        </div>
      ) : (
        <ul className="issue-list classic-issue-list" data-testid="classic-issue-list">
          {issues.map((issue, index) => <li key={`${issue.code}:${issue.path}:${index}`} className={`issue issue-${issue.severity}`}>
            <AlertTriangle size={15} className="issue-icon" aria-hidden="true" />
            <div>
              <p><strong>{issue.message}</strong></p>
              <small>{issue.path}{issue.jsonPath ? ` · ${issue.jsonPath}` : ""}</small>
              {issue.hint && <small>{issue.hint}</small>}
            </div>
          </li>)}
        </ul>
      )}
    </PanelSection>
  );
}
