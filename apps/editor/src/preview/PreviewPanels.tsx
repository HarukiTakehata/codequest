/** Presentational pieces of the local preview overlay. Pure props, no draft writes. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChoiceAnswer } from "@codequest/event-runtime";
import { useEditorI18n } from "../i18n/editorStrings";
import { blockedCells } from "../model/map-ops";
import type { EditorBundle, EditorMap, EventFile } from "../model/types";
import { paintPreview } from "./draw";
import type { PreviewPlayer } from "./engine";
import type { HostState } from "./host";

export interface DialogPrompt { text: string; speaker?: string; resolve: () => void }
export interface ChoicePrompt { prompt: string; options: Array<{ id: string; text: string }>; cancellable: boolean; resolve: (answer: ChoiceAnswer) => void }
export interface InputPrompt { prompt: string; resolve: (value: string | null) => void }

interface StageProps {
  bundle: EditorBundle; map: EditorMap; images: Record<string, HTMLImageElement | undefined>;
  player: PreviewPlayer; zoom: number; showCollision: boolean;
}

export function PreviewStage({ bundle, map, images, player, zoom, showCollision }: StageProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const blocked = useMemo(() => new Set(blockedCells(bundle, map).map((cell) => `${cell.x},${cell.y}`)), [bundle, map]);
  useEffect(() => {
    const context = ref.current?.getContext("2d");
    if (context) paintPreview(context, bundle, map, images, player, showCollision, blocked);
  }, [bundle, map, images, player, showCollision, blocked]);
  const width = map.width * map.tileWidth;
  const height = map.height * map.tileHeight;
  return (
    <div className="preview-canvas-scroll" data-testid="preview-canvas-scroll">
      <canvas ref={ref} width={width} height={height}
        style={{ width: width * zoom, height: height * zoom }}
        className="preview-canvas" data-testid="preview-canvas" aria-label="preview map" />
      <div className="sr-only" data-testid="preview-player" data-x={player.x} data-y={player.y} data-direction={player.direction}>
        {player.x},{player.y},{player.direction}
      </div>
    </div>
  );
}

interface PanelProps {
  map: EditorMap; player: PreviewPlayer; state: HostState; logs: string[]; events: EventFile[];
  mapId: string; showCollision: boolean; zoom: number;
  onReset: () => void; onToggleCollision: () => void; onZoom: (zoom: number) => void; onRun: (event: EventFile) => void;
}

export function DebugPanel({ map, player, state, logs, events, mapId, showCollision, zoom, onReset, onToggleCollision, onZoom, onRun }: PanelProps) {
  const { tx } = useEditorI18n();
  const variables = Object.entries(state.variables);
  const items = Object.entries(state.items);
  const quests = variables.filter(([key]) => key.startsWith("quest:"));
  return (
    <aside className="preview-debug" data-testid="preview-debug">
      <h3>{tx("cx.run.debug")}</h3>
      <dl className="preview-facts">
        <dt>{tx("cx.run.map")}</dt><dd data-testid="preview-map-id">{mapId} · {map.name}</dd>
        <dt>{tx("cx.run.coords")}</dt><dd data-testid="preview-coords">({player.x}, {player.y}) · {player.direction}</dd>
        <dt>{tx("cx.run.zoom")}</dt><dd>{[1, 2, 3].map((value) => (
          <button key={value} type="button" className={`preview-chip ${zoom === value ? "is-active" : ""}`}
            data-testid={`preview-zoom-${value}`} onClick={() => onZoom(value)}>{value}×</button>
        ))}</dd>
      </dl>
      <div className="preview-controls">
        <button type="button" className="button button-outline button-small" data-testid="preview-collision"
          aria-pressed={showCollision} onClick={onToggleCollision}>{tx("cx.run.collision")} {showCollision ? "ON" : "OFF"}</button>
        <button type="button" className="button button-outline button-small" data-testid="preview-reset" onClick={onReset}>{tx("cx.run.reset")} (R)</button>
      </div>
      <div className="preview-status" data-testid="preview-status">
        BGM: {state.bgm ?? "—"} · {tx("cx.run.weather")}: {state.weather ?? "—"} · {tx("cx.run.camera")}: {state.camera ?? "—"}
      </div>
      <h4>{tx("cx.run.variables")}</h4>
      <ul className="preview-list" data-testid="preview-variables">{variables.length ? variables.map(([key, value]) => <li key={key}><code>{key}</code> = {String(value)}</li>) : <li>—</li>}</ul>
      <h4>{tx("cx.run.items")} / {tx("cx.run.skills")} / {tx("cx.run.quests")}</h4>
      <ul className="preview-list" data-testid="preview-items">
        {items.map(([key, value]) => <li key={key}><code>{key}</code> ×{value}</li>)}
        {state.skills.map((key) => <li key={`s-${key}`}>{tx("cx.run.skill")}: {key}</li>)}
        {quests.map(([key, value]) => <li key={key}><code>{key}</code> = {String(value)}</li>)}
        {!items.length && !state.skills.length && !quests.length && <li>—</li>}
      </ul>
      <h4>{tx("cx.run.events")}</h4>
      <ul className="preview-list" data-testid="preview-events">{events.length ? events.map((event) => (
        <li key={event.id}><button type="button" data-testid={`preview-event-${event.id}`} onClick={() => onRun(event)}>{event.name} <small>{event.trigger.on}</small></button></li>
      )) : <li>—</li>}</ul>
      <h4>{tx("cx.run.log")}</h4>
      <ul className="preview-list preview-log" data-testid="preview-log">{logs.length ? logs.map((entry, index) => <li key={index}>{entry}</li>) : <li>—</li>}</ul>
      {state.notices.length > 0 && <ul className="preview-list" data-testid="preview-notices">{state.notices.slice(-3).map((entry, index) => <li key={index}>{entry}</li>)}</ul>}
    </aside>
  );
}

interface PromptProps {
  dialog: DialogPrompt | null; choice: ChoicePrompt | null; input: InputPrompt | null;
}

export function PromptBar({ dialog, choice, input }: PromptProps) {
  const { tx } = useEditorI18n();
  const [value, setValue] = useState("");
  useEffect(() => { setValue(""); }, [input]);
  if (dialog) return (
    <div className="preview-prompt" data-testid="preview-dialog" role="status">
      {dialog.speaker && <strong>{dialog.speaker}</strong>}
      <span data-testid="preview-dialog-text">{dialog.text}</span>
      <button type="button" data-testid="preview-dialog-continue" onClick={dialog.resolve}>{tx("cx.run.continue")} ↵</button>
    </div>
  );
  if (choice) return (
    <div className="preview-prompt" data-testid="preview-choice" role="group" aria-label={choice.prompt}>
      <span>{choice.prompt}</span>
      {choice.options.map((option) => (
        <button key={option.id} type="button" data-testid={`preview-choice-${option.id}`} onClick={() => choice.resolve(option.id)}>{option.text}</button>
      ))}
      {choice.cancellable && <button type="button" data-testid="preview-choice-cancel" onClick={() => choice.resolve(null)}>{tx("cx.run.cancel")}</button>}
    </div>
  );
  if (input) return (
    <form className="preview-prompt" data-testid="preview-input" onSubmit={(event) => { event.preventDefault(); input.resolve(value); }}>
      <label>{input.prompt}<input autoFocus value={value} onChange={(event) => setValue(event.target.value)} data-testid="preview-input-field" /></label>
      <button type="submit">{tx("cx.run.continue")}</button>
    </form>
  );
  return null;
}
