import { CLASSIC_GUIDE_TARGETS, type ClassicDialogueNode, type ClassicGuideTarget } from "../../../../../src/lib/classic/format";
import { useEditorI18n, type EditorKey } from "../../i18n/editorStrings";
import { defaultCondition, nextId, type ClassicDocument } from "../../classic/model";
import { ConditionList, WritesEditor } from "./ConditionEditor";
import { Field } from "./Fields";

const GUIDE_LABEL_KEYS: Record<ClassicGuideTarget, EditorKey> = {
  levels: "cx.classic.guide.levels",
  level: "cx.classic.guide.level",
  overview: "cx.classic.guide.overview",
  document: "cx.classic.guide.document",
  problem: "cx.classic.guide.problem",
  editor: "cx.classic.guide.editor",
  actions: "cx.classic.guide.actions",
  goals: "cx.classic.guide.goals",
  testcases: "cx.classic.guide.testcases",
  judge: "cx.classic.guide.judge",
  result: "cx.classic.guide.result",
};

interface NodeEditorProps {
  doc: ClassicDocument;
  node: ClassicDialogueNode;
  onPatch: (patch: Record<string, unknown>) => void;
  onRename: (id: string) => void;
}

export function NodeEditor({ doc, node, onPatch, onRename }: NodeEditorProps) {
  const { tx } = useEditorI18n();
  const targets = [...new Set(Object.values(doc.dialogues).flatMap((item) => item.nodes.map((entry) => entry.id)))]
    .map((value) => ({ value, label: value }));
  const speakers = doc.course.speakers
    .map((speaker) => ({ value: speaker.id, label: speaker.id }));
  const speakerField = (
    <Field label={tx("cx.classic.speaker")} value={"speakerId" in node ? node.speakerId ?? "" : ""}
      options={[{ value: "", label: tx("cx.classic.none") }, ...speakers]}
      onChange={(speakerId) => onPatch({ speakerId: speakerId || undefined })} />
  );
  const nextField = (value: string, key: string, label = tx("cx.classic.next")) => (
    <Field label={label} value={value} options={targets} onChange={(next) => onPatch({ [key]: next })} />
  );

  return (
    <div className="classic-node-form" data-testid={`classic-node-${node.id}`}>
      <Field label={tx("cx.classic.nodeId")} value={node.id} testId={`classic-node-id-${node.id}`} onChange={onRename} />
      {node.type === "end" && <span>{tx("cx.classic.node.end")}</span>}
      {node.type === "line" && <>
        {speakerField}
        <Field label={tx("cx.classic.text")} value={node.text} multiline testId={`classic-node-text-${node.id}`} onChange={(text) => onPatch({ text })} />
        <Field label={tx("cx.classic.guideTarget")} value={node.guide?.target ?? ""} testId={`classic-node-guide-${node.id}`}
          hint={tx("cx.classic.guideTargetHint")}
          options={[
            { value: "", label: tx("cx.classic.guide.none") },
            ...CLASSIC_GUIDE_TARGETS.map((target) => ({ value: target, label: tx(GUIDE_LABEL_KEYS[target]) })),
          ]}
          onChange={(target) => onPatch({ guide: target ? { target, title: node.guide?.title } : undefined })} />
        {node.guide && <Field label={tx("cx.classic.guideTitle")} value={node.guide.title ?? ""} testId={`classic-node-guide-title-${node.id}`}
          onChange={(title) => onPatch({ guide: { ...node.guide, title: title.trim() || undefined } })} />}
        <Field label={tx("cx.classic.voice")} value={node.voiceMediaId ?? ""} testId={`classic-node-voice-${node.id}`}
          hint={tx("cx.asset.dropHint")}
          onMediaDrop={(voiceMediaId) => onPatch({ voiceMediaId })}
          onChange={(voiceMediaId) => onPatch({ voiceMediaId: voiceMediaId.trim() || undefined })} />
        {nextField(node.next, "next")}
      </>}
      {node.type === "choice" && <>
        {speakerField}
        <Field label={tx("cx.classic.prompt")} value={node.prompt} onChange={(prompt) => onPatch({ prompt })} />
        {node.options.map((option, index) => <div key={option.id} className="classic-node-option">
          <div className="classic-list-row">
            <Field label={tx("cx.classic.nodeId")} value={option.id} onChange={(id) => onPatch({
              options: node.options.map((item, position) => position === index ? { ...item, id } : item),
            })} />
            <Field label={tx("cx.classic.optionText")} value={option.text} onChange={(text) => onPatch({
              options: node.options.map((item, position) => position === index ? { ...item, text } : item),
            })} />
            <Field label={tx("cx.classic.next")} value={option.next} options={targets} onChange={(next) => onPatch({
              options: node.options.map((item, position) => position === index ? { ...item, next } : item),
            })} />
          </div>
          <ConditionList doc={doc} value={option.conditions ?? []} onChange={(conditions) => onPatch({
            options: node.options.map((item, position) => position === index
              ? { ...item, conditions: conditions.length ? conditions : undefined } : item),
          })} />
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeOption")}
            disabled={node.options.length <= 1} onClick={() => onPatch({
              options: node.options.filter((_, position) => position !== index),
            })}>×</button>
        </div>)}
        <div className="classic-node-add">
          <button type="button" className="button button-outline button-small" data-testid={`classic-add-option-${node.id}`} onClick={() => onPatch({
            options: [...node.options, {
              id: nextId("opt", node.options.map((option) => option.id)),
              text: "新的选项", next: node.options[0]?.next ?? node.id,
            }],
          })}>{tx("cx.classic.addOption")}</button>
        </div>
      </>}
      {node.type === "branch" && <>
        {node.cases.map((item, index) => <div key={index} className="classic-node-option">
          <ConditionList doc={doc} value={[item.condition]} onChange={(conditions) => onPatch({
            cases: node.cases.map((branch, position) => position === index
              ? { ...branch, condition: conditions[0] ?? branch.condition } : branch),
          })} />
          <Field label={tx("cx.classic.next")} value={item.next} options={targets} onChange={(next) => onPatch({
            cases: node.cases.map((branch, position) => position === index ? { ...branch, next } : branch),
          })} />
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeCase")}
            disabled={node.cases.length <= 1} onClick={() => onPatch({
              cases: node.cases.filter((_, position) => position !== index),
            })}>×</button>
        </div>)}
        <div className="classic-node-add">
          <button type="button" className="button button-outline button-small" data-testid={`classic-add-case-${node.id}`} onClick={() => onPatch({
            cases: [...node.cases, { condition: defaultCondition(doc), next: node.elseNext }],
          })}>{tx("cx.classic.addCase")}</button>
        </div>
        {nextField(node.elseNext, "elseNext", tx("cx.classic.elseNext"))}
      </>}
      {node.type === "set" && <>
        <WritesEditor doc={doc} value={node.writes} onChange={(writes) => onPatch({ writes })} />
        {nextField(node.next, "next")}
      </>}
    </div>
  );
}
