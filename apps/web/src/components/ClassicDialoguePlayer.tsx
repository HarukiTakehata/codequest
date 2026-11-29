import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClassicDialogue, ClassicDialogueNode } from "../api";
import { useI18n } from "../i18n/I18nProvider";

export type DialogueTraceEntry = { nodeId: string; optionId: string };
interface Props {
  dialogue: ClassicDialogue;
  variables: Record<string, unknown>;
  onComplete: (trace: DialogueTraceEntry[]) => void;
}

function evalCondition(condition: any, vars: Record<string, unknown>): boolean {
  if (!condition || typeof condition !== "object") return false;
  if (condition.kind === "var") {
    const left = vars[String(condition.key)];
    const op = String(condition.op);
    const right = condition.value;
    if (op === "eq") return left === right;
    if (op === "neq") return left !== right;
    const l = typeof left === "number" ? left : Number(left);
    const r = typeof right === "number" ? right : Number(right);
    if (!Number.isFinite(l) || !Number.isFinite(r)) return false;
    if (op === "gt") return l > r; if (op === "gte") return l >= r; if (op === "lt") return l < r; if (op === "lte") return l <= r;
  }
  return false;
}

function availableOptions(node: ClassicDialogueNode, vars: Record<string, unknown>) {
  return (node.options ?? []).filter((opt) => (opt.conditions ?? []).every((c) => evalCondition(c, vars)));
}

export function ClassicDialoguePlayer({ dialogue, variables, onComplete }: Props) {
  const { t } = useI18n();
  const [nodeId, setNodeId] = useState(dialogue.startNodeId);
  const [trace, setTrace] = useState<DialogueTraceEntry[]>([]);
  const [shown, setShown] = useState("");
  const [typing, setTyping] = useState(false);
  const [auto, setAuto] = useState(false);
  const done = useRef(false);
  const nodeMap = useMemo(() => new Map(dialogue.nodes.map((n) => [n.id, n])), [dialogue]);
  const node = nodeMap.get(nodeId);
  const speaker = dialogue.speakers.find((s) => s.id === node?.speakerId)?.name;
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const text = node?.type === "line" ? node.text ?? "" : node?.type === "choice" ? node.prompt ?? "" : "";
  const options = node?.type === "choice" ? availableOptions(node, variables) : [];

  const finish = useCallback((nextTrace: DialogueTraceEntry[]) => {
    if (done.current) return;
    done.current = true;
    onComplete(nextTrace);
  }, [onComplete]);

  const goNext = useCallback((nextId: string | undefined, nextTrace = trace) => {
    if (!nextId) return finish(nextTrace);
    const nextNode = nodeMap.get(nextId);
    if (!nextNode || nextNode.type === "end") return finish(nextTrace);
    if (nextNode.type === "set" || nextNode.type === "branch") {
      let target = nextNode.next;
      if (nextNode.type === "branch") {
        target = nextNode.elseNext;
        for (const c of nextNode.cases ?? []) {
          if (evalCondition(c.condition, variables)) { target = c.next; break; }
        }
      }
      goNext(target, nextTrace);
      return;
    }
    setTrace(nextTrace);
    setNodeId(nextId);
  }, [finish, nodeMap, trace, variables]);

  useEffect(() => { done.current = false; setNodeId(dialogue.startNodeId); setTrace([]); setShown(""); }, [dialogue.id, dialogue.startNodeId]);
  useEffect(() => {
    if (!node || (node.type !== "line" && node.type !== "choice")) { setShown(""); setTyping(false); return; }
    if (reduced || !dialogue.typewriter.enabled) { setShown(text); setTyping(false); return; }
    setShown(""); setTyping(true);
    let i = 0;
    const cps = Math.max(1, dialogue.typewriter.charsPerSecond || 30);
    const timer = window.setInterval(() => {
      i += 1;
      setShown(text.slice(0, i));
      if (i >= text.length) { window.clearInterval(timer); setTyping(false); }
    }, Math.max(16, 1000 / cps));
    return () => window.clearInterval(timer);
  }, [dialogue.typewriter.charsPerSecond, dialogue.typewriter.enabled, nodeId, reduced, text, node]);

  const advance = useCallback(() => {
    if (!node) return;
    if (typing) { setShown(text); setTyping(false); return; }
    if (node.type === "line") goNext(node.next);
  }, [goNext, node, text, typing]);

  const choose = useCallback((optionId: string, next: string) => {
    if (typing) return;
    const nextTrace = [...trace, { nodeId: nodeId, optionId }];
    goNext(next, nextTrace);
  }, [goNext, nodeId, trace, typing]);

  useEffect(() => {
    if (!auto || typing || !node || node.type !== "line") return;
    const delay = Math.max(0, dialogue.typewriter.autoAdvanceMs || 1200);
    const timer = window.setTimeout(() => advance(), delay);
    return () => window.clearTimeout(timer);
  }, [advance, auto, dialogue.typewriter.autoAdvanceMs, node, typing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); finish(trace); return; }
      if ((event.key === "Enter" || event.key === " ") && node?.type === "line") { event.preventDefault(); advance(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, finish, node?.type, trace]);

  if (!node) return null;
  return (
    <section className="classic-dialogue" aria-label={t("classic.dialogue")} data-tour="classic-dialogue">
      <div className="classic-dialogue-head">
        <div>
          <p className="eyebrow">{t("classic.dialogue")}</p>
          <h3>{dialogue.title}</h3>
        </div>
        <div className="classic-dialogue-actions">
          <label className="classic-auto"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{t("classic.dialogueAuto")}</label>
          <button type="button" className="button button-ghost" onClick={() => finish(trace)}>{t("classic.dialogueSkip")}</button>
        </div>
      </div>
      <div className="classic-dialogue-body" onClick={() => { if (node.type === "line") advance(); }} role={node.type === "line" ? "button" : undefined} tabIndex={node.type === "line" ? 0 : undefined}>
        {speaker && <p className="classic-speaker">{speaker}</p>}
        <p className="classic-dialogue-text">{shown}{typing ? <span className="classic-caret" aria-hidden="true" /> : null}</p>
        {node.type === "choice" && !typing && (
          <div className="classic-choices" aria-label={t("classic.dialogueChoice")}> 
            {options.map((opt) => (
              <button key={opt.id} type="button" className="button button-outline classic-choice" onClick={() => choose(opt.id, opt.next)}>{opt.text}</button>
            ))}
          </div>
        )}
      </div>
      {node.type === "line" && !typing && <div className="classic-dialogue-foot"><button type="button" className="button button-primary" onClick={advance}>{t("classic.dialogueNext")}</button></div>}
    </section>
  );
}
