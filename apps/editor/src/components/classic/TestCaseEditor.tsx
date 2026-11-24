import { Plus, Trash2 } from "lucide-react";
import { useEditorI18n, type EditorKey } from "../../i18n/editorStrings";
import { nextId } from "../../classic/model";
import type {
  ClassicCaseVisibility, ClassicChallengeJson, ClassicTestCaseJson,
} from "../../../../../src/lib/classic/format";

const MODES = ["exact", "eol", "ws", "regex-line", "numeric-tol"] as const;
const MODE_KEYS: Record<(typeof MODES)[number], EditorKey> = {
  exact: "cx.classic.mode.exact",
  eol: "cx.classic.mode.eol",
  ws: "cx.classic.mode.ws",
  "regex-line": "cx.classic.mode.regexLine",
  "numeric-tol": "cx.classic.mode.numericTol",
};
const VISIBILITIES: ClassicCaseVisibility[] = ["public", "title", "hidden"];
const VISIBILITY_KEYS: Record<ClassicCaseVisibility, EditorKey> = {
  public: "cx.classic.visibility.public",
  title: "cx.classic.visibility.title",
  hidden: "cx.classic.visibility.hidden",
};

interface Props {
  challenge: ClassicChallengeJson;
  onChange: (testCases: ClassicTestCaseJson[]) => void;
}

export function TestCaseEditor({ challenge, onChange }: Props) {
  const { tx } = useEditorI18n();
  const patchCase = (index: number, patch: Partial<ClassicTestCaseJson>) => {
    onChange(challenge.testCases.map((test, position) => position === index ? { ...test, ...patch } : test));
  };
  const addCase = () => {
    const number = challenge.testCases.length + 1;
    onChange([...challenge.testCases, {
      id: nextId("t", challenge.testCases.map((test) => test.id)),
      name: tx("cx.classic.caseDefaultName", { number }),
      stdin: "", expected: "", mode: "eol", visibility: "public",
    }]);
  };

  return (
    <div className="classic-testcase-editor" data-testid="classic-testcase-editor">
      <div className="classic-testcase-head">
        <strong>{tx("cx.classic.testCases")}</strong>
        <span className="count-badge">{challenge.testCases.length}</span>
      </div>
      <p className="classic-testcase-hint">{tx("cx.classic.testCasesHint")}</p>
      {challenge.testCases.map((test, index) => (
        <div className="classic-testcase-card" key={test.id} data-testid={`classic-testcase-${test.id}`}>
          <div className="classic-testcase-card-head">
            <span className="classic-testcase-number">{String(index + 1).padStart(2, "0")}</span>
            <input className="field" value={test.name} aria-label={tx("cx.classic.caseName")}
              onChange={(event) => patchCase(index, { name: event.target.value })} />
            <select className="field" value={test.visibility} aria-label={tx("cx.classic.caseVisibility")} data-testid={`classic-testcase-visibility-${test.id}`}
              onChange={(event) => patchCase(index, { visibility: event.target.value as ClassicCaseVisibility })}>
              {VISIBILITIES.map((visibility) => <option key={visibility} value={visibility}>{tx(VISIBILITY_KEYS[visibility])}</option>)}
            </select>
            <button type="button" className="icon-button" aria-label={tx("cx.classic.removeTestCase")} disabled={challenge.testCases.length <= 1}
              onClick={() => onChange(challenge.testCases.filter((_, position) => position !== index))}>
              <Trash2 size={15} />
            </button>
          </div>
          <div className="classic-testcase-fields">
            <label><span>stdin</span><textarea className="field" rows={2} value={test.stdin} spellCheck={false}
              onChange={(event) => patchCase(index, { stdin: event.target.value })} /></label>
            <label><span>{tx("cx.classic.caseExpected")}</span><textarea className="field" rows={2} value={test.expected} spellCheck={false}
              onChange={(event) => patchCase(index, { expected: event.target.value })} /></label>
          </div>
          <label className="classic-testcase-mode">{tx("cx.classic.caseMode")}
            <select className="field" value={test.mode ?? "eol"} onChange={(event) => patchCase(index, { mode: event.target.value as ClassicTestCaseJson["mode"] })}>
              {MODES.map((mode) => <option key={mode} value={mode}>{tx(MODE_KEYS[mode])}</option>)}
            </select>
          </label>
        </div>
      ))}
      <button type="button" className="button button-outline button-small" data-testid="classic-add-testcase" onClick={addCase}>
        <Plus size={15} />{tx("cx.classic.addTestCase")}
      </button>
    </div>
  );
}
