/** Local-only playable preview. Reads the current draft; never writes it back or connects to a server. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearRunOnceState, type ChoiceAnswer, type EventJson, type RunContext } from "@codequest/event-runtime";
import { useEditorI18n } from "../i18n/editorStrings";
import { getEvents } from "../model/project";
import type { Direction, EditorBundle, EventFile } from "../model/types";
import { DebugPanel, PreviewStage, PromptBar, type ChoicePrompt, type DialogPrompt, type InputPrompt } from "./PreviewPanels";
import { canEnter, candidatesFor, DIRECTION_DELTAS, onceKey, resolveMapId, runPreviewEvent, shouldRun, spawnFor, type PreviewPlayer, type TriggerContext } from "./engine";
import { MemoryEventHost, type HostState, type HostUi } from "./host";
import { SectionHelp } from "../components/SectionHelp";

interface Session { controller: AbortController; ctx: RunContext; host: MemoryEventHost; seen: Set<string> }
const snapshot = (host: MemoryEventHost): HostState => ({
  ...host.state, variables: { ...host.state.variables }, items: { ...host.state.items },
  skills: [...host.state.skills], notices: [...host.state.notices],
});

export interface PreviewOverlayProps {
  bundle: EditorBundle;
  images: Record<string, HTMLImageElement | undefined>;
  onClose: () => void;
}

export function PreviewOverlay({ bundle, images, onClose }: PreviewOverlayProps) {
  const { tx } = useEditorI18n();
  const draft = useRef(bundle).current;
  const events = useMemo(() => getEvents(draft), [draft]);
  const startId = resolveMapId(draft, draft.project.start.mapId);
  const startPoint = () => ({ ...spawnFor(draft, startId, draft.project.start.spawn), direction: draft.project.start.spawnDirection });
  const [dialog, setDialog] = useState<DialogPrompt | null>(null);
  const [choice, setChoice] = useState<ChoicePrompt | null>(null);
  const [input, setInput] = useState<InputPrompt | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [showCollision, setShowCollision] = useState(false);
  const [mapId, setMapId] = useState(startId);
  const [player, setPlayer] = useState<PreviewPlayer>(startPoint);
  const mapIdRef = useRef(mapId);
  const playerRef = useRef(player);
  mapIdRef.current = mapId;
  playerRef.current = player;

  const ui: HostUi = {
    text: (text, speaker) => new Promise((resolve) => setDialog({ text, speaker, resolve: () => { setDialog(null); resolve(true); } })),
    choice: (prompt, options, cancellable) => new Promise<ChoiceAnswer>((resolve) => setChoice({
      prompt, options, cancellable, resolve: (answer) => { setChoice(null); resolve(answer); },
    })),
    input: (prompt) => new Promise<string | null>((resolve) => setInput({
      prompt, resolve: (value) => { setInput(null); resolve(value); },
    })),
    teleport: (position) => {
      const map = draft.maps[mapIdRef.current];
      if (!map) return;
      setPlayer((current) => ({
        ...current, x: Math.max(0, Math.min(map.width - 1, position.x)),
        y: Math.max(0, Math.min(map.height - 1, position.y)),
        ...(position.direction ? { direction: position.direction } : {}),
      }));
    },
    changeMap: (nextId, spawn) => {
      const id = resolveMapId(draft, nextId);
      setMapId(id);
      setPlayer({ ...spawnFor(draft, id, spawn), direction: "down" });
      setLogs((current) => [...current, `[changeMap] ${nextId} → ${id}`].slice(-80));
    },
    move: (route) => {
      for (const step of route) {
        const delta = DIRECTION_DELTAS[step.dir];
        for (let index = 0; index < step.steps; index += 1) {
          const map = draft.maps[mapIdRef.current];
          const current = playerRef.current;
          const next = { x: current.x + delta.x, y: current.y + delta.y, direction: step.dir };
          if (map && canEnter(draft, map, next.x, next.y)) { playerRef.current = next; setPlayer(next); }
        }
      }
    },
    log: (op, args) => setLogs((current) => [...current, `[host] ${op} ${JSON.stringify(args)}`].slice(-80)),
  };

  const makeSession = (): Session => {
    const controller = new AbortController();
    const ctx: RunContext = { signal: controller.signal, clock: { sleep: (ms) => new Promise((done) => window.setTimeout(done, ms)) } };
    clearRunOnceState(ctx);
    const variables = Object.fromEntries((draft.project.variables ?? []).map((item) => [item.key, item.default]));
    return { controller, ctx, host: new MemoryEventHost(ui, ctx, variables), seen: new Set<string>() };
  };
  const [session, setSession] = useState<Session>(makeSession);
  const [state, setState] = useState<HostState>(() => snapshot(session.host));
  const busy = useRef(false);

  const run = useCallback(async (active: Session, event: EventFile, trigger?: TriggerContext) => {
    if (busy.current || active.ctx.signal.aborted) return;
    const json = event as unknown as EventJson;
    if (trigger && !shouldRun(json, trigger, active.seen)) return;
    const key = trigger ? onceKey(json, trigger.kind) : null;
    if (key) active.seen.add(key);
    busy.current = true;
    try {
      const result = await runPreviewEvent(json, active.host, active.ctx, (effects) => {
        setLogs((current) => [...current, ...effects.map((entry) => `[${entry.blockId}] ${entry.type}.${entry.op}`)].slice(-80));
        setState(snapshot(active.host));
      });
      if (result.error) setLogs((current) => [...current, `! ${result.error?.code}: ${result.error?.message}`].slice(-80));
    } finally { busy.current = false; }
  }, []);

  const runTriggers = useCallback(async (active: Session, id: string, position: PreviewPlayer, previous?: PreviewPlayer) => {
    const map = draft.maps[id];
    if (!map) return;
    for (const trigger of ["autorun", "touch", "enterZone"] as const) {
      for (const object of candidatesFor(trigger, map, position)) {
        const event = events.find((item) => item.id === object.eventId);
        if (!event) continue;
        await run(active, event, {
          kind: trigger, object, current: position,
          previous: previous ? { x: previous.x, y: previous.y } : undefined,
          mapEntry: trigger === "autorun",
        });
      }
    }
  }, [draft, events, run]);

  useEffect(() => { void runTriggers(session, mapId, playerRef.current); }, [session, mapId, runTriggers]);

  const close = useCallback(() => {
    dialog?.resolve(); choice?.resolve(null); input?.resolve(null);
    session.controller.abort(); clearRunOnceState(session.ctx); onClose();
  }, [session, onClose, dialog, choice, input]);
  const reset = useCallback(() => {
    dialog?.resolve(); choice?.resolve(null); input?.resolve(null);
    session.controller.abort();
    clearRunOnceState(session.ctx);
    const next = makeSession();
    const position = startPoint();
    setSession(next); setState(snapshot(next.host)); setLogs([]);
    setDialog(null); setChoice(null); setInput(null);
    setMapId(startId); mapIdRef.current = startId;
    setPlayer(position); playerRef.current = position;
  }, [session, draft, startId, dialog, choice, input]);

  const move = useCallback(async (direction: Direction) => {
    if (dialog || choice || input || busy.current || session.host.state.inputLocked) return;
    const map = draft.maps[mapIdRef.current];
    const current = playerRef.current;
    if (!map) return;
    const delta = DIRECTION_DELTAS[direction];
    const next: PreviewPlayer = { x: current.x + delta.x, y: current.y + delta.y, direction };
    if (!canEnter(draft, map, next.x, next.y)) return;
    playerRef.current = next;
    setPlayer(next);
    await runTriggers(session, mapIdRef.current, next, current);
  }, [dialog, choice, input, session, draft, runTriggers]);

  const interact = useCallback(() => {
    if (dialog) { dialog.resolve(); return; }
    if (choice || input || busy.current) return;
    const map = draft.maps[mapIdRef.current];
    if (!map) return;
    for (const object of candidatesFor("action", map, playerRef.current)) {
      const event = events.find((item) => item.id === object.eventId);
      if (event) void run(session, event, { kind: "action", object, current: playerRef.current });
    }
  }, [dialog, choice, input, session, draft, events, run]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)));
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (typing && !input) return;
      const key = event.key.toLowerCase();
      const vectors: Record<string, Direction> = {
        arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", w: "up", s: "down", a: "left", d: "right",
      };
      if (dialog && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); dialog.resolve(); return; }
      if (dialog || choice || input) { if (vectors[key] || key === "r" || key === "c") { event.preventDefault(); event.stopPropagation(); } return; }
      if (vectors[key]) { event.preventDefault(); event.stopPropagation(); void move(vectors[key]); return; }
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); interact(); return; }
      if (key === "r") { event.preventDefault(); event.stopPropagation(); reset(); return; }
      if (key === "c") { event.preventDefault(); event.stopPropagation(); setShowCollision((value) => !value); return; }
      if (["1", "2", "3"].includes(key)) { event.preventDefault(); event.stopPropagation(); setZoom(Number(key)); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [close, dialog, choice, input, move, interact, reset]);

  const map = draft.maps[mapId];
  if (!map) return null;
  return (
    <div className="run-preview-backdrop" role="dialog" aria-modal="true" aria-label={tx("cx.run.title")} data-testid="run-preview-overlay">
      <section className="run-preview-modal">
        <header className="run-preview-header">
          <h2>{tx("cx.run.title")}</h2>
          <span className="preview-local-badge" data-testid="preview-local-badge">{tx("cx.run.localOnly")}</span>
          <SectionHelp anchor="editor-preview" section={tx("cx.run.title")} />
          <button type="button" className="icon-button" data-testid="preview-close" aria-label={tx("cx.help.close")} onClick={close}>×</button>
        </header>
        <p className="preview-help" data-testid="preview-help">{tx("cx.help.preview")}</p>
        <div className="run-preview-body">
          <div className="preview-main">
            <PreviewStage bundle={draft} map={map} images={images} player={player} zoom={zoom} showCollision={showCollision} />
            <PromptBar dialog={dialog} choice={choice} input={input} />
          </div>
          <DebugPanel map={map} player={player} state={state} logs={logs} events={events} mapId={mapId}
            showCollision={showCollision} zoom={zoom} onReset={reset} onToggleCollision={() => setShowCollision((value) => !value)}
            onZoom={setZoom} onRun={(event) => void run(session, event)} />
        </div>
      </section>
    </div>
  );
}
