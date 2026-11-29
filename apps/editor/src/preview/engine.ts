/** Pure preview rules: movement, trigger selection, spawn resolution, abort-safe effect emission. */
import {
  runEvent, type EventHost, type EventJson, type Point, type RunContext, type RunResult, type Spawn,
} from "@codequest/event-runtime";
import { isBlocked } from "../model/map-ops";
import type { Direction, EditorBundle, EditorMap, MapObject } from "../model/types";

export type TriggerKind = "action" | "touch" | "enterZone" | "autorun";
export interface PreviewPlayer extends Point { direction: Direction }
export interface TriggerContext {
  kind: TriggerKind;
  object: MapObject;
  current: Point;
  previous?: Point;
  mapEntry?: boolean;
}

export const DIRECTION_DELTAS: Record<Direction, Point> = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};

/** Collision layer=1, tileset collision=true and map bounds block; zones never block. */
export function canEnter(bundle: EditorBundle, map: EditorMap, x: number, y: number): boolean {
  return !isBlocked(bundle, map, x, y);
}

export function insideZone(object: MapObject, point: Point): boolean {
  return point.x >= object.x && point.y >= object.y
    && point.x < object.x + (object.width ?? 1)
    && point.y < object.y + (object.height ?? 1);
}

function hitsPoint(object: MapObject, point: Point): boolean {
  return object.kind === "point" && object.x === point.x && object.y === point.y;
}

/** Faces first; falls back to the tile the player is standing on. Zones are never action targets. */
export function actionTargets(map: EditorMap, player: PreviewPlayer): MapObject[] {
  const delta = DIRECTION_DELTAS[player.direction];
  const front = { x: player.x + delta.x, y: player.y + delta.y };
  const points = map.objects.filter((object) => hitsPoint(object, player));
  const facing = map.objects.filter((object) => hitsPoint(object, front));
  return facing.length ? facing : points;
}

export function candidatesFor(kind: TriggerKind, map: EditorMap, player: PreviewPlayer): MapObject[] {
  if (kind === "action") return actionTargets(map, player);
  if (kind === "touch") return map.objects.filter((object) => hitsPoint(object, player));
  if (kind === "enterZone") return map.objects.filter((object) => object.kind === "zone" && insideZone(object, player));
  return map.objects;
}

/** Explicit runs from the debug panel bypass trigger matching; `forced` is used there. */
export function shouldRun(event: EventJson, context: TriggerContext, seen: ReadonlySet<string>): boolean {
  if (event.trigger.on !== context.kind) return false;
  if (context.kind === "touch" && context.previous
    && context.previous.x === context.current.x && context.previous.y === context.current.y) return false;
  if (context.kind === "enterZone" && context.previous && insideZone(context.object, context.previous)) return false;
  if (context.kind === "autorun" && !context.mapEntry) return false;
  const trigger = event.trigger;
  if (trigger.on !== "action" && trigger.once === true) {
    const key = `${context.kind}:${event.id}`;
    if (seen.has(key)) return false;
  }
  return true;
}

export function onceKey(event: EventJson, kind: TriggerKind): string | null {
  const trigger = event.trigger;
  if (trigger.on === "action" || trigger.on !== kind) return null;
  return trigger.once === true ? `${kind}:${event.id}` : null;
}

export function resolveMapId(bundle: EditorBundle, mapId: string): string {
  if (bundle.maps[mapId]) return mapId;
  if (bundle.maps[bundle.project.start.mapId]) return bundle.project.start.mapId;
  return Object.keys(bundle.maps)[0] ?? "";
}

const clamp = (value: number, max: number): number => Math.max(0, Math.min(Math.max(0, max), Math.floor(value) || 0));

/** Direct spawn or a named entrance; always clamped into the current map. */
export function spawnFor(bundle: EditorBundle, mapId: string, spawn: Spawn): Point {
  const map = bundle.maps[resolveMapId(bundle, mapId)];
  if (!map) return { x: 0, y: 0 };
  let point = bundle.project.start.spawn;
  if ("x" in spawn) point = { x: spawn.x, y: spawn.y };
  else {
    const entrance = bundle.project.maps.find((meta) => meta.id === map.id)?.entrances
      ?.find((entry) => entry.name === spawn.entrance);
    if (entrance) point = { x: entrance.x, y: entrance.y };
  }
  return { x: clamp(point.x, map.width - 1), y: clamp(point.y, map.height - 1) };
}

/** No effects reach the UI after abort, even if a host call settles later. */
export async function runPreviewEvent(
  event: EventJson, host: EventHost, ctx: RunContext, emit: (effects: RunResult["effects"]) => void,
): Promise<RunResult> {
  const result = await runEvent(event, host, ctx);
  if (ctx.signal.aborted) return { ...result, status: "aborted", effects: [] };
  emit(result.effects);
  return result;
}
