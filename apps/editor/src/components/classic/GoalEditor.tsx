import { Plus, Trash2 } from "lucide-react";
import { useEditorI18n, type EditorKey } from "../../i18n/editorStrings";
import { nextId } from "../../classic/model";
import type { ClassicChallengeJson } from "../../../../../src/lib/classic/format";

type Goal = ClassicChallengeJson["goals"][number];
type GoalCheck = Goal["check"];
type GoalKind = GoalCheck["kind"];

// c2w-strongly-coupled kinds (file-exists, command-stdout) temporarily hidden from editor.
const KINDS: GoalKind[] = [
  "source-regex",
  "source-not-regex",
  "output-contains",
  "output-regex",
  "exit-code",
  "testcase",
];

const KIND_KEYS: Record<GoalKind, EditorKey> = {
  "source-regex": "cx.classic.goalKind.source-regex",
  "source-not-regex": "cx.classic.goalKind.source-not-regex",
  "output-contains": "cx.classic.goalKind.output-contains",
  "output-regex": "cx.classic.goalKind.output-regex",
  "exit-code": "cx.classic.goalKind.exit-code",
  "file-exists": "cx.classic.goalKind.file-exists",
  "command-stdout": "cx.classic.goalKind.command-stdout",
  testcase: "cx.classic.goalKind.testcase",
};

const FLAG_OPTIONS: Array<{ value: string; key: EditorKey }> = [
  { value: "", key: "cx.classic.goal.flag.none" },
  { value: "i", key: "cx.classic.goal.flag.i" },
  { value: "m", key: "cx.classic.goal.flag.m" },
  { value: "s", key: "cx.classic.goal.flag.s" },
  { value: "u", key: "cx.classic.goal.flag.u" },
  { value: "im", key: "cx.classic.goal.flag.im" },
  { value: "is", key: "cx.classic.goal.flag.is" },
  { value: "ms", key: "cx.classic.goal.flag.ms" },
  { value: "ims", key: "cx.classic.goal.flag.ims" },
];

function defaultCheck(kind: GoalKind): GoalCheck {
  switch (kind) {
    case "source-regex":
    case "source-not-regex":
      return { kind, pattern: "" };
    case "output-contains":
      return { kind, value: "" };
    case "output-regex":
      return { kind, pattern: "" };
    case "exit-code":
      return { kind, value: 0 };
    case "file-exists":
      return { kind, path: "" };
    case "command-stdout":
      return { kind, command: "", expect: "" };
    case "testcase":
      return { kind, all: true };
  }
}

interface Props {
  challenge: ClassicChallengeJson;
  onChange: (patch: Pick<ClassicChallengeJson, "goals" | "requireAllGoals">) => void;
}

export function GoalEditor({ challenge, onChange }: Props) {
  const { tx } = useEditorI18n();
  const goals = challenge.goals ?? [];

  const patchGoals = (next: Goal[]) => onChange({ goals: next, requireAllGoals: challenge.requireAllGoals ?? false });
  const patchGoal = (index: number, patch: Partial<Goal>) => {
    patchGoals(goals.map((goal, i) => (i === index ? { ...goal, ...patch } : goal)));
  };
  const patchCheck = (index: number, check: GoalCheck) => patchGoal(index, { check });

  const addGoal = () => {
    const id = nextId("g", goals.map((goal) => goal.id));
    patchGoals([...goals, { id, text: tx("cx.classic.goalDefaultText", { number: goals.length + 1 }), check: defaultCheck("source-regex") }]);
  };

  return (
    <div className="classic-testcase-editor" data-testid="classic-goal-editor">
      <div className="classic-testcase-head">
        <strong>{tx("cx.classic.goals")}</strong>
        <span className="count-badge">{goals.length}</span>
      </div>
      <p className="classic-testcase-hint">{tx("cx.classic.goalsHint")}</p>

      <label className="classic-checkbox" style={{ marginBottom: "0.75rem" }}>
        <input
          type="checkbox"
          checked={challenge.requireAllGoals ?? false}
          data-testid="classic-require-all-goals"
          onChange={(event) => onChange({ goals, requireAllGoals: event.target.checked })}
        />
        <span>{tx("cx.classic.requireAllGoals")}</span>
      </label>

      {goals.map((goal, index) => {
        const check = goal.check as GoalCheck;
        const kind = check.kind as GoalKind;
        return (
          <div className="classic-testcase-card" key={goal.id} data-testid={`classic-goal-${goal.id}`}>
            <div className="classic-testcase-card-head">
              <span className="classic-testcase-number">{String(index + 1).padStart(2, "0")}</span>
              <input
                className="field"
                value={goal.text}
                aria-label={tx("cx.classic.goalText")}
                placeholder={tx("cx.classic.goalText")}
                data-testid={`classic-goal-text-${goal.id}`}
                onChange={(event) => patchGoal(index, { text: event.target.value })}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={tx("cx.classic.removeGoal")}
                data-testid={`classic-goal-remove-${goal.id}`}
                onClick={() => patchGoals(goals.filter((_, i) => i !== index))}
              >
                <Trash2 size={15} />
              </button>
            </div>

            <div className="classic-goal-fields">
              <label>
                <span>{tx("cx.classic.goalCheckKind")}</span>
                <select
                  className="field"
                  value={kind}
                  data-testid={`classic-goal-kind-${goal.id}`}
                  onChange={(event) => patchCheck(index, defaultCheck(event.target.value as GoalKind))}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>{tx(KIND_KEYS[k])}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tx("cx.classic.goalHint")}</span>
                <input
                  className="field"
                  value={goal.hint ?? ""}
                  data-testid={`classic-goal-hint-${goal.id}`}
                  onChange={(event) => patchGoal(index, { hint: event.target.value || undefined })}
                />
              </label>
            </div>

            <div className="classic-goal-fields">
              {(kind === "source-regex" || kind === "source-not-regex" || kind === "output-regex") && (
                <>
                  <label>
                    <span>{tx("cx.classic.goal.pattern")}</span>
                    <input
                      className="field"
                      value={(check as { pattern?: string }).pattern ?? ""}
                      data-testid={`classic-goal-pattern-${goal.id}`}
                      onChange={(event) => patchCheck(index, { ...check, pattern: event.target.value } as GoalCheck)}
                    />
                  </label>
                  <label>
                    <span>{tx("cx.classic.goal.flags")}</span>
                    <select
                      className="field"
                      value={(check as { flags?: string }).flags ?? ""}
                      data-testid={`classic-goal-flags-${goal.id}`}
                      onChange={(event) => {
                        const flags = event.target.value;
                        const next: Record<string, unknown> = { ...check, flags };
                        if (!flags) delete next.flags;
                        patchCheck(index, next as GoalCheck);
                      }}
                    >
                      {(() => {
                        const current = (check as { flags?: string }).flags ?? "";
                        const options = FLAG_OPTIONS.some((option) => option.value === current)
                          ? FLAG_OPTIONS
                          : [...FLAG_OPTIONS, { value: current, key: "cx.classic.goal.flags" as EditorKey }];
                        return options.map((option) => (
                          <option key={option.value || "__none__"} value={option.value}>
                            {option.value === current && !FLAG_OPTIONS.some((preset) => preset.value === current)
                              ? current
                              : tx(option.key)}
                          </option>
                        ));
                      })()}
                    </select>
                  </label>
                </>
              )}
              {kind === "output-contains" && (
                <label>
                  <span>{tx("cx.classic.goal.value")}</span>
                  <input
                    className="field"
                    value={String((check as { value?: unknown }).value ?? "")}
                    data-testid={`classic-goal-value-${goal.id}`}
                    onChange={(event) => patchCheck(index, { kind, value: event.target.value } as GoalCheck)}
                  />
                </label>
              )}
              {kind === "exit-code" && (
                <label>
                  <span>{tx("cx.classic.goal.value")}</span>
                  <input
                    className="field"
                    type="number"
                    value={Number((check as { value?: unknown }).value ?? 0)}
                    data-testid={`classic-goal-value-${goal.id}`}
                    onChange={(event) => patchCheck(index, { kind, value: Number(event.target.value) } as GoalCheck)}
                  />
                </label>
              )}
              {kind === "file-exists" && (
                <label>
                  <span>{tx("cx.classic.goal.path")}</span>
                  <input
                    className="field"
                    value={(check as { path?: string }).path ?? ""}
                    data-testid={`classic-goal-path-${goal.id}`}
                    onChange={(event) => patchCheck(index, { kind, path: event.target.value } as GoalCheck)}
                  />
                </label>
              )}
              {kind === "command-stdout" && (
                <>
                  <label>
                    <span>{tx("cx.classic.goal.command")}</span>
                    <input
                      className="field"
                      value={(check as { command?: string }).command ?? ""}
                      data-testid={`classic-goal-command-${goal.id}`}
                      onChange={(event) => patchCheck(index, { ...check, command: event.target.value } as GoalCheck)}
                    />
                  </label>
                  <label>
                    <span>{tx("cx.classic.goal.expect")}</span>
                    <input
                      className="field"
                      value={(check as { expect?: string }).expect ?? ""}
                      data-testid={`classic-goal-expect-${goal.id}`}
                      onChange={(event) => patchCheck(index, { ...check, expect: event.target.value } as GoalCheck)}
                    />
                  </label>
                </>
              )}
              {kind === "testcase" && (
                <>
                  <label className="classic-checkbox">
                    <input
                      type="checkbox"
                      checked={(check as { all?: boolean }).all ?? false}
                      data-testid={`classic-goal-all-${goal.id}`}
                      onChange={(event) => {
                        const all = event.target.checked;
                        if (all) patchCheck(index, { kind, all: true } as GoalCheck);
                        else patchCheck(index, { kind, id: (check as { id?: string }).id ?? "" } as GoalCheck);
                      }}
                    />
                    <span>{tx("cx.classic.goal.all")}</span>
                  </label>
                  {!((check as { all?: boolean }).all) && (
                    <label>
                      <span>{tx("cx.classic.goal.testcaseId")}</span>
                      <input
                        className="field"
                        value={(check as { id?: string }).id ?? ""}
                        data-testid={`classic-goal-testcase-id-${goal.id}`}
                        onChange={(event) => patchCheck(index, { kind, id: event.target.value } as GoalCheck)}
                      />
                    </label>
                  )}
                </>
              )}
            </div>

            <label className="classic-checkbox">
              <input
                type="checkbox"
                checked={goal.hidden ?? false}
                data-testid={`classic-goal-hidden-${goal.id}`}
                onChange={(event) => patchGoal(index, { hidden: event.target.checked || undefined })}
              />
              <span>{tx("cx.classic.goalHidden")}</span>
            </label>
          </div>
        );
      })}

      <button type="button" className="button button-outline button-small" data-testid="classic-add-goal" onClick={addGoal}>
        <Plus size={15} />{tx("cx.classic.addGoal")}
      </button>
    </div>
  );
}