import { useMemo, useState } from "react";
import { Play, Trash2 } from "lucide-react";
import { validateClassicDialogue } from "../../../../../src/lib/classic/validate-dialogue";
import type { ClassicDialogueJson, ClassicDialogueNode } from "../../../../../src/lib/classic/format";
import type { ClassicValidationIssue } from "../../../../../src/lib/classic/validation-helpers";
import { useEditorI18n } from "../../i18n/editorStrings";
import {
  addNode, outgoingTargets, patchNode, removeNode, renameNode, updateDialogue,
  type ClassicDocument, type ClassicUi,
} from "../../classic/model";
import { DeleteNodeDialog } from "./DeleteNodeDialog";
import { Field } from "./Fields";
import { NodeEditor } from "./NodeEditor";

interface Props {
  doc: ClassicDocument;
  dialogue: ClassicDialogueJson | undefined;
  selectedNode: ClassicDialogueNode | null;
  previewDialogueRun?: number;
  onDoc: (next: ClassicDocument) => void;
  onUi: (patch: Partial<ClassicUi>) => void;
}

const NODE_TYPES = [
  ["line", "cx.classic.node.line"], ["choice", "cx.classic.node.choice"],
  ["branch", "cx.classic.node.branch"], ["set", "cx.classic.node.set"], ["end", "cx.classic.node.end"],
] as const;

function nodeSummary(node: ClassicDialogueNode): string {
  if (node.type === "line") return node.text;
  if (node.type === "choice") return node.prompt;
  if (node.type === "branch") return `→ ${node.elseNext}`;
  if (node.type === "set") return node.writes.map((w) => `${w.key} ${w.op} ${JSON.stringify(w.value)}`).join(", ");
  return "END";
}

export function ClassicFlow({ doc, dialogue, selectedNode, previewDialogueRun, onDoc, onUi }: Props) {
  const { tx } = useEditorI18n();
  const [showMeta, setShowMeta] = useState(false);
  const [pendingDeleteNodeId, setPendingDeleteNodeId] = useState<string | null>(null);
  const issues: ClassicValidationIssue[] = [];
  if (dialogue) validateClassicDialogue(dialogue, `classic/dialogues/${dialogue.id}.json`, doc.course.variables, new Set(doc.course.levelOrder), new Set(), issues);
  const issueByNode = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const issue of issues) {
      const m = /\$\.nodes\[(\d+)\]/.exec(issue.jsonPath ?? "");
      if (!m || !dialogue) continue;
      const node = dialogue.nodes[Number(m[1])];
      if (!node) continue;
      map.set(node.id, [...(map.get(node.id) ?? []), issue.message]);
    }
    return map;
  }, [dialogue, issues]);

  if (!dialogue) return <p className="classic-empty">{tx("cx.classic.flow.empty")}</p>;

  const pendingDeleteNode = pendingDeleteNodeId
    ? dialogue.nodes.find((node) => node.id === pendingDeleteNodeId) ?? null
    : null;
  const canRemoveNode = (node: ClassicDialogueNode) => node.type !== "end" && dialogue.nodes.length > 1;
  const removeNodeTitle = (node: ClassicDialogueNode) => node.type === "end"
    ? tx("cx.classic.removeNodeEndDisabled")
    : dialogue.nodes.length <= 1 ? tx("cx.classic.removeNodeLastDisabled") : tx("cx.classic.removeNode");
  const confirmRemoveNode = () => {
    if (!pendingDeleteNode) return;
    const removedIndex = dialogue.nodes.findIndex((node) => node.id === pendingDeleteNode.id);
    const next = removeNode(doc, dialogue.id, pendingDeleteNode.id);
    const nextDialogue = next.dialogues[dialogue.id];
    const remaining = dialogue.nodes.filter((node) => node.id !== pendingDeleteNode.id);
    const successor = outgoingTargets(pendingDeleteNode).find((id) => remaining.some((node) => node.id === id));
    const nextSelection = dialogue.startNodeId === pendingDeleteNode.id
      ? nextDialogue?.startNodeId
      : successor ?? remaining[removedIndex]?.id ?? remaining.at(-1)?.id ?? nextDialogue?.startNodeId;
    onDoc(next);
    onUi({ nodeId: nextSelection ?? null });
    setPendingDeleteNodeId(null);
  };

  return (
    <div className="classic-flow">
      <div className="classic-flow-toolbar">
        <button type="button" className="button button-primary button-small" data-testid="classic-play-dialogue"
          onClick={() => onUi({ previewDialogueId: dialogue.id, previewDialogueRun: (previewDialogueRun ?? 0) + 1 })}>
          <Play size={13} aria-hidden="true" />{tx("cx.classic.playDialogue")}
        </button>
        <button type="button" className="button button-outline button-small" onClick={() => setShowMeta((v) => !v)}>
          {showMeta ? tx("cx.classic.nodes") : tx("cx.classic.tab.course")}
        </button>
        <div className="classic-flow-add">
          {NODE_TYPES.map(([type, label]) => <button key={type} type="button" className="button button-outline button-small"
            data-testid={`classic-add-node-${type}`} onClick={() => {
              const next = addNode(doc, dialogue.id, type);
              const added = next.dialogues[dialogue.id]?.nodes.find((n) => !dialogue.nodes.some((o) => o.id === n.id));
              onDoc(next);
              if (added) onUi({ nodeId: added.id });
            }}>{tx(label)}</button>)}
        </div>
      </div>

      {showMeta && <div className="classic-flow-meta">
        <Field label={tx("cx.classic.dialogueId")} value={dialogue.id} testId="classic-dialogue-id" onChange={(id) => {
          if (!id || id === dialogue.id) return;
          const next = { ...doc.dialogues };
          delete next[dialogue.id];
          next[id] = { ...dialogue, id };
          onUi({ dialogueId: id });
          onDoc({ ...doc, dialogues: next });
        }} />
        <Field label={tx("cx.classic.dialogueTitle")} value={dialogue.title} onChange={(title) => onDoc(updateDialogue(doc, dialogue.id, { title }))} />
        <Field label={tx("cx.classic.startNode")} value={dialogue.startNodeId} testId="classic-dialogue-start"
          options={dialogue.nodes.map((node) => ({ value: node.id, label: node.id }))}
          onChange={(startNodeId) => onDoc(updateDialogue(doc, dialogue.id, { startNodeId }))} />
        <fieldset className="classic-speakers">
          <legend>{tx("cx.classic.speakers")}</legend>
          {dialogue.speakers.map((speaker) => <div key={speaker.id} className="classic-list-row">
            <Field label={tx("cx.classic.speakerId")} value={speaker.id} onChange={(id) => onDoc(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, id } : item),
              nodes: dialogue.nodes.map((node) => "speakerId" in node && node.speakerId === speaker.id ? { ...node, speakerId: id || undefined } : node),
            }))} />
            <Field label={tx("cx.classic.speakerName")} value={speaker.name} onChange={(name) => onDoc(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, name } : item),
            }))} />
            <Field label={tx("cx.classic.speakerSubtitle")} value={speaker.subtitle ?? ""} testId={`classic-speaker-subtitle-${speaker.id}`} onChange={(subtitle) => onDoc(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, subtitle: subtitle.trim() || undefined } : item),
            }))} />
            <Field label={tx("cx.classic.speakerPortrait")} value={speaker.portraitMediaId ?? ""} testId={`classic-speaker-portrait-${speaker.id}`} onChange={(portraitMediaId) => onDoc(updateDialogue(doc, dialogue.id, {
              speakers: dialogue.speakers.map((item) => item.id === speaker.id ? { ...item, portraitMediaId: portraitMediaId.trim() || undefined } : item),
            }))} />
            <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeSpeaker")}
              onClick={() => onDoc(updateDialogue(doc, dialogue.id, {
                speakers: dialogue.speakers.filter((item) => item.id !== speaker.id),
                nodes: dialogue.nodes.map((node) => "speakerId" in node && node.speakerId === speaker.id ? { ...node, speakerId: undefined } : node),
              }))}>×</button>
          </div>)}
          <button type="button" className="button button-outline button-small" onClick={() => onDoc(updateDialogue(doc, dialogue.id, {
            speakers: [...dialogue.speakers, { id: `speaker${dialogue.speakers.length + 1}`, name: `Speaker ${dialogue.speakers.length + 1}` }],
          }))}>{tx("cx.classic.addSpeaker")}</button>
        </fieldset>
        <div className="classic-list-row">
          <label><input type="checkbox" checked={dialogue.typewriter.enabled} onChange={(event) => onDoc(updateDialogue(doc, dialogue.id, {
            typewriter: { ...dialogue.typewriter, enabled: event.target.checked },
          }))} /> {tx("cx.classic.typewriter")}</label>
          <Field label={tx("cx.classic.charsPerSecond")} type="number" value={dialogue.typewriter.charsPerSecond}
            onChange={(text) => onDoc(updateDialogue(doc, dialogue.id, { typewriter: { ...dialogue.typewriter, charsPerSecond: Number(text) } }))} />
          <Field label={tx("cx.classic.autoAdvanceMs")} type="number" value={dialogue.typewriter.autoAdvanceMs}
            onChange={(text) => onDoc(updateDialogue(doc, dialogue.id, { typewriter: { ...dialogue.typewriter, autoAdvanceMs: Number(text) } }))} />
        </div>
      </div>}

      <div className="classic-flow-canvas" data-testid="classic-dialogue-graph">
        {dialogue.nodes.map((node, index) => {
          const selected = selectedNode?.id === node.id;
          const targets = outgoingTargets(node);
          const nodeIssues = issueByNode.get(node.id) ?? [];
          return <div key={node.id} className={`classic-flow-node${selected ? " is-selected" : ""}${nodeIssues.length ? " has-issue" : ""}`}
            data-testid={`classic-node-select-${node.id}`}>
            <div className="classic-flow-node-card">
              <button type="button" className="classic-flow-node-select" aria-pressed={selected} onClick={() => onUi({ nodeId: node.id })}>
                <div className="classic-flow-node-head">
                  <span className="classic-flow-node-index">{index + 1}</span>
                  <code>{node.id}</code>
                  <span className="classic-flow-node-type">{tx(`cx.classic.node.${node.type}` as "cx.classic.node.line")}</span>
                  {dialogue.startNodeId === node.id && <span className="classic-flow-badge">START</span>}
                  {node.type === "line" && node.guide && <span className="classic-flow-badge">GUIDE · {node.guide.target}</span>}
                </div>
                <p className="classic-flow-node-text">{nodeSummary(node)}</p>
                <div className="classic-flow-node-edges">
                  {targets.length ? targets.map((t) => <span key={t} className="classic-flow-edge">→ {t}</span>) : <span className="classic-flow-edge">—</span>}
                </div>
                {nodeIssues.length > 0 && <p className="classic-flow-node-issue">{nodeIssues[0]}</p>}
              </button>
              <button type="button" className="button button-ghost button-small classic-flow-node-delete"
                aria-label={tx("cx.classic.removeNodeNamed", { id: node.id })}
                title={removeNodeTitle(node)}
                disabled={!canRemoveNode(node)}
                data-testid={`classic-remove-node-${node.id}`}
                onClick={() => setPendingDeleteNodeId(node.id)}>
                <Trash2 size={13} aria-hidden="true" />
                <span>{tx("cx.classic.removeNode")}</span>
              </button>
            </div>
            {index < dialogue.nodes.length - 1 && <div className="classic-flow-connector" aria-hidden="true" />}
          </div>;
        })}
      </div>

      <div className="classic-flow-inspector">
        {selectedNode ? <>
          <div className="classic-flow-inspector-head">
            <strong>{selectedNode.id}</strong>
            <button type="button" className="button button-danger button-small"
              aria-label={tx("cx.classic.removeNodeNamed", { id: selectedNode.id })}
              title={removeNodeTitle(selectedNode)}
              disabled={!canRemoveNode(selectedNode)}
              data-testid="classic-remove-selected-node"
              onClick={() => setPendingDeleteNodeId(selectedNode.id)}>
              <Trash2 size={13} aria-hidden="true" />
              {tx("cx.classic.removeNode")}
            </button>
          </div>
          <NodeEditor doc={doc} node={selectedNode}
            onPatch={(patch) => onDoc(patchNode(doc, dialogue.id, selectedNode.id, patch))}
            onRename={(id) => { onUi({ nodeId: id }); onDoc(renameNode(doc, dialogue.id, selectedNode.id, id)); }} />
        </> : <p className="classic-empty">{tx("cx.classic.flow.selectNode")}</p>}
      </div>

      {issues.length > 0 && <ul className="classic-node-issues" data-testid="classic-dialogue-issues">
        {issues.map((issue, index) => <li key={index}>{issue.message}</li>)}
      </ul>}
      {pendingDeleteNode && <DeleteNodeDialog nodeId={pendingDeleteNode.id}
        onCancel={() => setPendingDeleteNodeId(null)} onConfirm={confirmRemoveNode} />}
    </div>
  );
}