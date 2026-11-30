import { useEffect, useMemo, type KeyboardEvent } from "react";
import { useEditorI18n } from "../../i18n/editorStrings";
import type { ClassicDocument, ClassicUi } from "../../classic/model";
import type { ValidationIssue } from "../../model/types";
import { CoursePanel } from "./CoursePanel";
import { ClassicExplorer } from "./ClassicExplorer";
import { ClassicFlow } from "./ClassicFlow";
import { ClassicIssuesPanel } from "./ClassicIssuesPanel";
import { ClassicPreview } from "./ClassicPreview";
import { LevelPanel } from "./LevelPanel";

interface ClassicEditorProps {
  doc: ClassicDocument;
  ui: ClassicUi;
  issues: ValidationIssue[];
  onDoc: (next: ClassicDocument) => void;
  onUi: (patch: Partial<ClassicUi>) => void;
}

const FLOW_TABS = [
  { id: "course", label: "cx.classic.tab.course" },
  { id: "levels", label: "cx.classic.tab.levels" },
  { id: "dialogues", label: "cx.classic.tab.dialogues" },
  { id: "issues", label: "cx.classic.tab.issues" },
] as const;

export function ClassicEditor({ doc, ui, issues, onDoc, onUi }: ClassicEditorProps) {
  const { tx } = useEditorI18n();
  const dialogueId = ui.dialogueId ?? Object.keys(doc.dialogues)[0] ?? null;
  const dialogue = dialogueId ? doc.dialogues[dialogueId] : undefined;
  const levelId = ui.levelId ?? doc.course.levelOrder[0] ?? null;

  useEffect(() => {
    if (!ui.dialogueId && dialogueId) onUi({ dialogueId });
  }, [dialogueId, onUi, ui.dialogueId]);

  useEffect(() => {
    if (!dialogue) return;
    if (ui.nodeId && dialogue.nodes.some((node) => node.id === ui.nodeId)) return;
    onUi({ nodeId: dialogue.startNodeId });
  }, [dialogue, onUi, ui.nodeId]);

  const selectedNode = useMemo(
    () => dialogue?.nodes.find((node) => node.id === ui.nodeId) ?? dialogue?.nodes[0] ?? null,
    [dialogue, ui.nodeId],
  );

  const switchTabFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = FLOW_TABS.findIndex((tab) => tab.id === ui.tab);
    const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? FLOW_TABS.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + FLOW_TABS.length) % FLOW_TABS.length;
    const next = FLOW_TABS[nextIndex];
    onUi({ tab: next.id });
    document.getElementById(`classic-tab-${next.id}`)?.focus();
  };

  return (
    <div className="classic-workspace classic-workspace-flow" data-testid="classic-workspace">
      <div className="classic-flow-grid">
        <aside className="classic-explorer-pane" aria-label={tx("cx.classic.explorer")}>
          <ClassicExplorer doc={doc} ui={ui} onDoc={onDoc} onUi={onUi} />
        </aside>
        <section className="classic-preview-pane" aria-label={tx("cx.classic.teacherContent")}>
          <ClassicPreview
            doc={doc}
            levelId={levelId}
            teacherContent={ui.teacherContent ?? ""}
            onTeacherContentChange={(teacherContent) => onUi({ teacherContent })}
            onSelectLevel={(id) => onUi({ levelId: id })}
            previewDialogueId={ui.previewDialogueId}
            previewDialogueRun={ui.previewDialogueRun}
          />
        </section>
        <section className="classic-flow-pane" aria-label={tx("cx.classic.flow")}>
          <div className="classic-tabs classic-flow-tabs" role="tablist" aria-label={tx("cx.classic.flow")} onKeyDown={switchTabFromKeyboard}>
            {FLOW_TABS.map((tab) => <button key={tab.id} type="button" role="tab" id={`classic-tab-${tab.id}`}
              className={ui.tab === tab.id ? "is-active" : ""} aria-selected={ui.tab === tab.id} tabIndex={ui.tab === tab.id ? 0 : -1}
              data-testid={`classic-tab-${tab.id}`} onClick={() => onUi({ tab: tab.id })}>
              {tx(tab.label)}
            </button>)}
          </div>
          <div className="classic-flow-panel" role="tabpanel" aria-labelledby={`classic-tab-${ui.tab}`} data-testid={`classic-panel-${ui.tab}`}>
            {ui.tab === "course" && <CoursePanel doc={doc} onChange={onDoc} />}
            {ui.tab === "levels" && <LevelPanel doc={doc} selectedId={ui.levelId} onSelect={(levelId) => onUi({ levelId })} onChange={onDoc} />}
            {ui.tab === "dialogues" && <ClassicFlow doc={doc} dialogue={dialogue} selectedNode={selectedNode} previewDialogueRun={ui.previewDialogueRun} onDoc={onDoc} onUi={onUi} />}
            {ui.tab === "issues" && <ClassicIssuesPanel issues={issues} />}
          </div>
        </section>
      </div>
    </div>
  );
}