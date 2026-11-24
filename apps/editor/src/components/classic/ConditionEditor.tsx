import type { ClassicCondition, ClassicVariableWrite } from "../../../../../src/lib/classic/format";
import { useEditorI18n } from "../../i18n/editorStrings";
import { defaultCondition, parsePrimitive, type ClassicDocument } from "../../classic/model";
import { Field } from "./Fields";

interface ConditionListProps {
  doc: ClassicDocument;
  value: ClassicCondition[];
  onChange: (next: ClassicCondition[]) => void;
  testId?: string;
}

type ConditionKindKey = "cx.classic.cond.var" | "cx.classic.cond.levelPassed" | "cx.classic.cond.all" | "cx.classic.cond.any" | "cx.classic.cond.not";

function kindOptions(tx: (key: ConditionKindKey) => string) {
  return [
    { value: "var", label: tx("cx.classic.cond.var") },
    { value: "levelPassed", label: tx("cx.classic.cond.levelPassed") },
    { value: "all", label: tx("cx.classic.cond.all") },
    { value: "any", label: tx("cx.classic.cond.any") },
    { value: "not", label: tx("cx.classic.cond.not") },
  ];
}

function ConditionRow({ doc, value, onChange, testId }: {
  doc: ClassicDocument; value: ClassicCondition; onChange: (next: ClassicCondition) => void; testId?: string;
}) {
  const { tx } = useEditorI18n();
  const variables = Object.keys(doc.course.variables);
  const levels = doc.course.levelOrder;
  const kind = value.kind;
  const patchChildren = (children: ClassicCondition[]) => {
    if (kind === "all" || kind === "any") onChange({ ...value, conditions: children });
    else if (kind === "not") onChange({ ...value, condition: children[0] ?? defaultCondition(doc) });
  };
  return (
    <div className="classic-condition" data-testid={testId}>
      <Field label={tx("cx.classic.condition")} value={kind} options={kindOptions(tx)} testId={testId ? `${testId}-kind` : undefined}
        onChange={(next) => {
          const fallback = defaultCondition(doc);
          if (next === "all" || next === "any") onChange({ kind: next, conditions: [fallback] });
          else if (next === "not") onChange({ kind: "not", condition: fallback });
          else if (next === "levelPassed") onChange({ kind: "levelPassed", levelId: levels[0] ?? "" });
          else onChange({ kind: "var", key: variables[0] ?? "", op: "eq", value: true });
        }} />
      {kind === "var" && <>
        <Field label={tx("cx.classic.cond.key")} value={value.key} options={variables.map((key) => ({ value: key, label: key }))}
          onChange={(key) => onChange({ ...value, key })} />
        <Field label={tx("cx.classic.cond.op")} value={value.op}
          options={["eq", "ne", "gt", "gte", "lt", "lte"].map((op) => ({ value: op, label: op }))}
          onChange={(op) => onChange({ ...value, op: op as "eq" })} />
        <Field label={tx("cx.classic.cond.value")} value={JSON.stringify(value.value)} onChange={(text) => onChange({ ...value, value: parsePrimitive(text) })} />
      </>}
      {kind === "levelPassed" && <Field label={tx("cx.classic.cond.level")} value={value.levelId}
        options={levels.map((id) => ({ value: id, label: doc.levels[id]?.title ?? id }))}
        onChange={(levelId) => onChange({ kind: "levelPassed", levelId })} />}
      {(kind === "all" || kind === "any") && <ConditionList doc={doc} value={value.conditions} onChange={patchChildren} />}
      {kind === "not" && <ConditionList doc={doc} value={[value.condition]} onChange={patchChildren} />}
    </div>
  );
}

export function ConditionList({ doc, value, onChange, testId }: ConditionListProps) {
  const { tx } = useEditorI18n();
  return (
    <div className="classic-condition-list" data-testid={testId}>
      {value.map((condition, index) => <div key={index} className="classic-condition-row">
        <ConditionRow doc={doc} value={condition} testId={testId ? `${testId}-${index}` : undefined}
          onChange={(next) => onChange(value.map((item, position) => position === index ? next : item))} />
        <button type="button" className="button button-ghost button-small" onClick={() => onChange(value.filter((_, position) => position !== index))}
          aria-label={tx("cx.classic.removeCondition")}>×</button>
      </div>)}
      <button type="button" className="button button-outline button-small" data-testid={testId ? `${testId}-add` : undefined}
        onClick={() => onChange([...value, defaultCondition(doc)])}>{tx("cx.classic.addCondition")}</button>
    </div>
  );
}

export function WritesEditor({ doc, value, onChange, testId }: {
  doc: ClassicDocument; value: ClassicVariableWrite[]; onChange: (next: ClassicVariableWrite[]) => void; testId?: string;
}) {
  const { tx } = useEditorI18n();
  const variables = Object.keys(doc.course.variables);
  return (
    <div className="classic-writes" data-testid={testId}>
      {value.map((write, index) => <div key={index} className="classic-write-row">
        <Field label={tx("cx.classic.cond.key")} value={write.key}
          options={variables.map((key) => ({ value: key, label: key }))}
          onChange={(key) => onChange(value.map((item, position) => position === index ? { ...item, key } : item))} />
        <Field label={tx("cx.classic.cond.op")} value={write.op}
          options={["set", "add", "sub"].map((op) => ({ value: op, label: op }))}
          onChange={(op) => onChange(value.map((item, position) => position === index ? { ...item, op: op as "set" } : item))} />
        <Field label={tx("cx.classic.cond.value")} value={JSON.stringify(write.value)}
          onChange={(text) => onChange(value.map((item, position) => position === index ? { ...item, value: parsePrimitive(text) } : item))} />
        <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeWrite")}
          onClick={() => onChange(value.filter((_, position) => position !== index))}>×</button>
      </div>)}
      <button type="button" className="button button-outline button-small" onClick={() => onChange([...value, { key: variables[0] ?? "", op: "set", value: true }])}>{tx("cx.classic.addWrite")}</button>
    </div>
  );
}
