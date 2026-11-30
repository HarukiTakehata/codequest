import { useState } from "react";
import { validateClassicDialogue } from "../../../../../src/lib/classic/validate-dialogue";
import type { ClassicValidationIssue } from "../../../../../src/lib/classic/validation-helpers";
import { useEditorI18n } from "../../i18n/editorStrings";
import {
  addDialogue, addNode, outgoingTargets, patchNode, removeDialogue, removeNode,
  renameNode, updateDialogue, type ClassicDocument,
} from "../../classic/model";
import { SectionHelp } from "../SectionHelp";
import { Field, PanelSection } from "./Fields";
import { NodeEditor } from "./NodeEditor";

interface DialoguePanelProps {
  doc: ClassicDocument;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (next: ClassicDocument) => void;
}

const NODE_TYPES = [
  ["line", "cx.classic.node.line"], ["choice", "cx.classic.node.choice"],
  ["branch", "cx.classic.node.branch"], ["set", "cx.classic.node.set"], ["end", "cx.classic.node.end"],
] as const;

export function DialoguePanel({ doc, selectedId, onSelect, onChange }: DialoguePanelProps) {
  const { tx } = useEditorI18n();
  const [nodeId, setNodeId] = useState<string | null>(null);
  const dialogue = selectedId ? doc.dialogues[selectedId] : undefined;
  const selectedNode = dialogue?.nodes.find((node) => node.id === nodeId) ?? dialogue?.nodes[0];
  const issues: ClassicValidationIssue[] = [];
  if (dialogue) validateClassicDialogue(dialogue, `classic/dialogues/${dialogue.id}.json`, doc.course.variables,
    new Set(doc.course.levelOrder), new Set(), issues);

  return (
    <div className="classic-panel-stack">
      <PanelSection title={tx("cx.classic.tab.dialogues")} help={<SectionHelp anchor="classic" section={tx("cx.classic.tab.dialogues")} />} testId="classic-dialogue-list">
        {Object.keys(doc.dialogues).length === 0 && <p>{tx("cx.classic.dialogueEmpty")}</p>}
        {Object.values(doc.dialogues).map((item) => <button key={item.id} type="button"
          className={`button button-outline button-small${item.id === selectedId ? " is-active" : ""}`}
          data-testid={`classic-dialogue-${item.id}`} onClick={() => onSelect(item.id)}>{item.title}</button>)}
        <button type="button" className="button button-primary button-small" data-testid="classic-add-dialogue" onClick={() => {
          const next = addDialogue(doc);
          onSelect(Object.keys(next.dialogues).at(-1) ?? null);
          onChange(next);
        }}>{tx("cx.classic.addDialogue")}</button>
      </PanelSection>

      {dialogue && <PanelSection title={dialogue.title} testId="classic-dialogue-form">
        <div className="classic-list-row">
          <Field label={tx("cx.classic.dialogueId")} value={dialogue.id} testId="classic-dialogue-id" onChange={(id) => {
            const next = { ...doc.dialogues };
            delete next[dialogue.id];
            next[id] = { ...dialogue, id };
            onSelect(id);
            onChange({ ...doc, dialogues: next });
          }} />
          <button type="button" className="button button-ghost button-small" data-testid="classic-remove-dialogue"
            aria-label={tx("cx.classic.removeDialogue")} onClick={() => { onChange(removeDialogue(doc, dialogue.id)); onSelect(null); }}>×</button>
        </div>
        <Field label={tx("cx.classic.dialogueTitle")} value={dialogue.title} onChange={(title) => onChange(updateDialogue(doc, dialogue.id, { title }))} />
        <Field label={tx("cx.classic.startNode")} value={dialogue.startNodeId} testId="classic-dialogue-start"
          options={dialogue.nodes.map((node) => ({ value: node.id, label: node.id }))}
          onChange={(startNodeId) => onChange(updateDialogue(doc, dialogue.id, { startNodeId }))} />
        <fieldset className="classic-speakers">
          <legend>{tx("cx.classic.speakers")}</legend>
          {dialogue.speakers.map((speaker) => <div key={speaker.id} className="classic-list-row">
            <Field label={tx("cx.classic.speakerId")} value={speaker.id} onChange={(id) => onChange(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, id } : item),
              nodes: dialogue.nodes.map((node) => "speakerId" in node && node.speakerId === speaker.id ? { ...node, speakerId: id || undefined } : node),
            }))} />
            <Field label={tx("cx.classic.speakerName")} value={speaker.name} onChange={(name) => onChange(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, name } : item),
            }))} />
            <Field label={tx("cx.classic.speakerSubtitle")} value={speaker.subtitle ?? ""} testId={`classic-speaker-subtitle-${speaker.id}`} onChange={(subtitle) => onChange(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, subtitle: subtitle.trim() || undefined } : item),
            }))} />
            <Field label={tx("cx.classic.speakerPortrait")} value={speaker.portraitMediaId ?? ""} onChange={(portraitMediaId) => onChange(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, portraitMediaId: portraitMediaId.trim() || undefined } : item),
            }))} />
            <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeSpeaker")}
              onClick={() => onChange(updateDialogue(doc, dialogue.id, {
                speakers: dialogue.speakers.filter((item) => item.id !== speaker.id),
                nodes: dialogue.nodes.map((node) => "speakerId" in node && node.speakerId === speaker.id ? { ...node, speakerId: undefined } : node),
              }))}>×</button>
          </div>)}
          <button type="button" className="button button-outline button-small" onClick={() => onChange(updateDialogue(doc, dialogue.id, {
            speakers: [...dialogue.speakers, { id: `speaker${dialogue.speakers.length + 1}`, name: `Speaker ${dialogue.speakers.length + 1}` }],
          }))}>{tx("cx.classic.addSpeaker")}</button>
        </fieldset>
        <div className="classic-list-row">
          <label><input type="checkbox" checked={dialogue.typewriter.enabled} onChange={(event) => onChange(updateDialogue(doc, dialogue.id, {
            typewriter: { ...dialogue.typewriter, enabled: event.target.checked },
          }))} /> {tx("cx.classic.typewriter")}</label>
          <Field label={tx("cx.classic.charsPerSecond")} type="number" value={dialogue.typewriter.charsPerSecond}
            onChange={(text) => onChange(updateDialogue(doc, dialogue.id, { typewriter: { ...dialogue.typewriter, charsPerSecond: Number(text) } }))} />
          <Field label={tx("cx.classic.autoAdvanceMs")} type="number" value={dialogue.typewriter.autoAdvanceMs}
            onChange={(text) => onChange(updateDialogue(doc, dialogue.id, { typewriter: { ...dialogue.typewriter, autoAdvanceMs: Number(text) } }))} />
        </div>
      </PanelSection>}

      {dialogue && <PanelSection title={tx("cx.classic.nodes")} testId="classic-node-list">
        {dialogue.nodes.map((node, index) => <div key={node.id} className="classic-list-row">
          <button type="button" className={`button button-outline button-small${node.id === selectedNode?.id ? " is-active" : ""}`}
            data-testid={`classic-node-select-${node.id}`} onClick={() => setNodeId(node.id)}>
            {index + 1}. {node.id} · {tx(`cx.classic.node.${node.type}` as "cx.classic.node.line")}
          </button>
        </div>)}
        <div className="classic-node-add">
          {NODE_TYPES.map(([type, label]) => <button key={type} type="button" className="button button-outline button-small"
            data-testid={`classic-add-node-${type}`} onClick={() => onChange(addNode(doc, dialogue.id, type))}>{tx(label)}</button>)}
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeNode")}
            disabled={selectedNode?.type === "end"} onClick={() => { if (selectedNode) onChange(removeNode(doc, dialogue.id, selectedNode.id)); }}>×</button>
        </div>
        {selectedNode && <NodeEditor doc={doc} node={selectedNode}
          onPatch={(patch) => onChange(patchNode(doc, dialogue.id, selectedNode.id, patch))}
          onRename={(id) => { setNodeId(id); onChange(renameNode(doc, dialogue.id, selectedNode.id, id)); }} />}
        <ul className="classic-graph-summary" data-testid="classic-dialogue-graph">
          {dialogue.nodes.map((node) => <li key={node.id}><code>{node.id}</code> → {outgoingTargets(node).join(", ") || "—"}</li>)}
        </ul>
        {issues.length > 0 && <ul className="classic-node-issues" data-testid="classic-dialogue-issues">
          {issues.map((issue, index) => <li key={index}>{issue.message}</li>)}
        </ul>}
      </PanelSection>}
    </div>
  );
}
