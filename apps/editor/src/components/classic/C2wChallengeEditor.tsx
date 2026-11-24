import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useEditorI18n, type EditorKey } from "../../i18n/editorStrings";
import { nextId } from "../../classic/model";
import type {
  ClassicC2wJson, ClassicChallengeJson, ClassicRuntimeCheckEntryJson, ClassicRuntimeCheckJson,
} from "../../../../../src/lib/classic/format";
import { Field } from "./Fields";
import { formatArgv, parseArgv } from "../../classic/argv";

type CheckKind = ClassicRuntimeCheckJson["kind"];

const CHECK_KINDS: CheckKind[] = [
  "file-exists",
  "file-contains",
  "file-sha256",
  "port-listening",
  "process-match",
];

const KIND_LABEL: Record<CheckKind, EditorKey> = {
  "file-exists": "cx.classic.c2w.kind.file-exists",
  "file-contains": "cx.classic.c2w.kind.file-contains",
  "file-sha256": "cx.classic.c2w.kind.file-sha256",
  "port-listening": "cx.classic.c2w.kind.port-listening",
  "process-match": "cx.classic.c2w.kind.process-match",
};

const DEFAULT_COMMAND = ["sh", "-c", "sh /workspace/answer.sh"];

function defaultCheck(kind: CheckKind): ClassicRuntimeCheckJson {
  switch (kind) {
    case "file-exists": return { kind, path: "/workspace/answer.sh" };
    case "file-contains": return { kind, path: "/workspace/answer.sh", value: "" };
    case "file-sha256": return { kind, path: "/workspace/answer.sh", sha256: "0".repeat(64) };
    case "port-listening": return { kind, port: 8080, protocol: "tcp" };
    case "process-match": return { kind, pattern: ".", flags: "i" };
  }
}

interface Props {
  challenge: ClassicChallengeJson;
  onChange: (patch: Partial<ClassicChallengeJson>) => void;
}

export function C2wChallengeEditor({ challenge, onChange }: Props) {
  const { tx } = useEditorI18n();
  const c2w = challenge.c2w;
  const [commandText, setCommandText] = useState(() => formatArgv(c2w?.command ?? DEFAULT_COMMAND));

  useEffect(() => {
    setCommandText(formatArgv(c2w?.command ?? DEFAULT_COMMAND));
  }, [c2w?.command]);

  if (!c2w) {
    return (
      <div className="classic-testcase-editor" data-testid="classic-c2w-editor">
        <div className="classic-testcase-head"><strong>{tx("cx.classic.c2w.title")}</strong></div>
        <p className="classic-testcase-hint">{tx("cx.classic.c2w.missing")}</p>
        <button type="button" className="button button-outline button-small" data-testid="classic-c2w-add"
          onClick={() => onChange({ c2w: { command: DEFAULT_COMMAND } })}>
          <Plus size={15} />{tx("cx.classic.c2w.add")}
        </button>
      </div>
    );
  }

  const checks = c2w.runtimeChecks ?? [];
  const patch = (next: Partial<ClassicC2wJson>) => onChange({ c2w: { ...c2w, ...next } });
  const patchChecks = (next: ClassicRuntimeCheckEntryJson[]) => patch({ runtimeChecks: next.length ? next : undefined });

  const commitCommand = () => {
    const argv = parseArgv(commandText);
    if (!argv.length) {
      setCommandText(formatArgv(c2w.command));
      return;
    }
    patch({ command: argv });
  };

  return (
    <div className="classic-testcase-editor" data-testid="classic-c2w-editor">
      <div className="classic-testcase-head">
        <strong>{tx("cx.classic.c2w.title")}</strong>
        <span className="count-badge">{checks.length}</span>
      </div>
      <p className="classic-testcase-hint">{tx("cx.classic.c2w.hint")}</p>

      <label className="classic-checkbox" style={{ display: "grid", gap: "0.35rem", marginBottom: "0.75rem" }}>
        <span>{tx("cx.classic.c2w.command")}</span>
        <input className="field" value={commandText} data-testid="classic-c2w-command"
          onChange={(event) => setCommandText(event.target.value)} onBlur={commitCommand}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commitCommand(); } }} />
      </label>
      <Field label={tx("cx.classic.c2w.cwd")} value={c2w.cwd ?? ""} testId="classic-c2w-cwd"
        onChange={(cwd) => patch({ cwd: cwd.trim() || undefined })} />

      <div className="classic-testcase-head" style={{ marginTop: "1rem" }}>
        <strong>{tx("cx.classic.c2w.checks")}</strong>
      </div>
      {checks.map((entry, index) => {
        const check = entry.check;
        const kind = check.kind;
        const replace = (next: ClassicRuntimeCheckJson) => patchChecks(checks.map((item, itemIndex) =>
          itemIndex === index ? { ...item, check: next } : item));
        return (
          <div className="classic-testcase-card" key={entry.id} data-testid={`classic-c2w-check-${entry.id}`}>
            <div className="classic-testcase-card-head">
              <span className="classic-testcase-number">{String(index + 1).padStart(2, "0")}</span>
              <input className="field" value={entry.name ?? ""} placeholder={tx("cx.classic.c2w.checkName")}
                aria-label={tx("cx.classic.c2w.checkName")}
                onChange={(event) => patchChecks(checks.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, name: event.target.value || undefined } : item))} />
              <button type="button" className="icon-button" aria-label={tx("cx.classic.c2w.removeCheck")}
                data-testid={`classic-c2w-check-remove-${entry.id}`}
                onClick={() => patchChecks(checks.filter((_, itemIndex) => itemIndex !== index))}>
                <Trash2 size={15} />
              </button>
            </div>

            <div className="classic-goal-fields">
              <label>
                <span>{tx("cx.classic.c2w.checkKind")}</span>
                <select className="field" value={kind} data-testid={`classic-c2w-check-kind-${entry.id}`}
                  onChange={(event) => replace(defaultCheck(event.target.value as CheckKind))}>
                  {CHECK_KINDS.map((item) => <option key={item} value={item}>{tx(KIND_LABEL[item])}</option>)}
                </select>
              </label>
            </div>

            <div className="classic-goal-fields">
              {check.kind === "file-exists" && (
                <label>
                  <span>{tx("cx.classic.goal.path")}</span>
                  <input className="field" value={check.path}
                    onChange={(event) => replace({ kind: "file-exists", path: event.target.value })} />
                </label>
              )}
              {check.kind === "file-contains" && (
                <>
                  <label>
                    <span>{tx("cx.classic.goal.path")}</span>
                    <input className="field" value={check.path}
                      onChange={(event) => replace({ ...check, path: event.target.value })} />
                  </label>
                  <label>
                    <span>{tx("cx.classic.goal.value")}</span>
                    <input className="field" value={check.value}
                      onChange={(event) => replace({ ...check, value: event.target.value })} />
                  </label>
                </>
              )}
              {check.kind === "file-sha256" && (
                <>
                  <label>
                    <span>{tx("cx.classic.goal.path")}</span>
                    <input className="field" value={check.path}
                      onChange={(event) => replace({ ...check, path: event.target.value })} />
                  </label>
                  <label>
                    <span>SHA-256</span>
                    <input className="field" value={check.sha256}
                      onChange={(event) => replace({ ...check, sha256: event.target.value })} />
                  </label>
                </>
              )}
              {check.kind === "port-listening" && (
                <>
                  <label>
                    <span>{tx("cx.classic.c2w.port")}</span>
                    <input className="field" type="number" value={check.port}
                      onChange={(event) => replace({ ...check, port: Number(event.target.value) || 1 })} />
                  </label>
                  <label>
                    <span>{tx("cx.classic.c2w.protocol")}</span>
                    <select className="field" value={check.protocol ?? "tcp"}
                      onChange={(event) => replace({ ...check, protocol: event.target.value as "tcp" | "udp" })}>
                      <option value="tcp">TCP</option>
                      <option value="udp">UDP</option>
                    </select>
                  </label>
                </>
              )}
              {check.kind === "process-match" && (
                <>
                  <label>
                    <span>{tx("cx.classic.goal.pattern")}</span>
                    <input className="field" value={check.pattern}
                      onChange={(event) => replace({ ...check, pattern: event.target.value })} />
                  </label>
                  <label>
                    <span>{tx("cx.classic.goal.flags")}</span>
                    <input className="field" value={check.flags ?? ""}
                      onChange={(event) => replace({ ...check, flags: event.target.value || undefined })} />
                  </label>
                </>
              )}
            </div>
          </div>
        );
      })}

      <button type="button" className="button button-outline button-small" data-testid="classic-c2w-add-check"
        onClick={() => {
          const id = nextId("c", checks.map((entry) => entry.id));
          patchChecks([...checks, { id, check: defaultCheck("file-exists") }]);
        }}>
        <Plus size={15} />{tx("cx.classic.c2w.addCheck")}
      </button>
    </div>
  );
}
