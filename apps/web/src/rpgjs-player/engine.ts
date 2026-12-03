/** Pure player rules shared by the learner page and the editor iframe preview. */
import {
  runEvent, type EventHost, type EventJson, type Point, type RunContext, type RunResult, type Spawn,
} from "@codequest/event-runtime";
import type { Direction, PlayerMap, PlayerObject, RpgjsPlayerCourse } from "./types";

export type TriggerKind = "action" | "touch" | "enterZone" | "autorun";
export interface PlayerPosition extends Point { direction: Direction }
export interface TriggerContext {
  kind: TriggerKind;
  object: PlayerObject;
  current: Point;
  previous?: Point;
  mapEntry?: boolean;
}

export const DIRECTION_DELTAS: Record<Direction, Point> = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};

function collisionKeys(course: RpgjsPlayerCourse): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [id, tileset] of Object.entries(course.tilesets)) {
    result.set(id, new Set(tileset.tiles.filter((tile) => tile.collision).map((tile) => tile.key)));
  }
  return result;
}

/** Collision layer OR per-tile custom collision; zones never block. */
export function canEnter(
  course: RpgjsPlayerCourse, map: PlayerMap, x: number, y: number,
  collisions = collisionKeys(course),
): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const index = y * map.width + x;
  for (const layer of map.layers) {
    if (layer.kind === "collision" && layer.data[index] === 1) return false;
  }
  for (const layer of map.layers) {
    if (layer.kind !== "tiles") continue;
    const cell = layer.data[index];
    if (cell && typeof cell === "object" && collisions.get(cell.tilesetId)?.has(cell.tileKey)) return false;
  }
  return true;
}

export function blockedCells(course: RpgjsPlayerCourse, map: PlayerMap): Array<{ x: number; y: number }> {
  const collisions = collisionKeys(course);
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) if (!canEnter(course, map, x, y, collisions)) cells.push({ x, y });
  }
  return cells;
}

export function insideZone(object: PlayerObject, point: Point): boolean {
  return point.x >= object.x && point.y >= object.y
    && point.x < object.x + (object.width ?? 1)
    && point.y < object.y + (object.height ?? 1);
}

function hitsPoint(object: PlayerObject, point: Point): boolean {
  return object.kind === "point" && object.x === point.x && object.y === point.y;
}

/** Faces first; falls back to the tile the player is standing on. Zones are never action targets. */
export function actionTargets(map: PlayerMap, player: PlayerPosition): PlayerObject[] {
  const delta = DIRECTION_DELTAS[player.direction];
  const front = { x: player.x + delta.x, y: player.y + delta.y };
  const points = map.objects.filter((object) => hitsPoint(object, player));
  const facing = map.objects.filter((object) => hitsPoint(object, front));
  return facing.length ? facing : points;
}

export function candidatesFor(kind: TriggerKind, map: PlayerMap, player: PlayerPosition): PlayerObject[] {
  if (kind === "action") return actionTargets(map, player);
  if (kind === "touch") return map.objects.filter((object) => hitsPoint(object, player));
  if (kind === "enterZone") return map.objects.filter((object) => object.kind === "zone" && insideZone(object, player));
  return map.objects;
}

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

export function resolveMapId(course: RpgjsPlayerCourse, mapId: string): string {
  if (course.maps[mapId]) return mapId;
  if (course.maps[course.project.start.mapId]) return course.project.start.mapId;
  return Object.keys(course.maps)[0] ?? "";
}

const clamp = (value: number, max: number): number => Math.max(0, Math.min(Math.max(0, max), Math.floor(value) || 0));

/** Direct spawn or a named entrance; always clamped into the current map. */
export function spawnFor(course: RpgjsPlayerCourse, mapId: string, spawn: Spawn): Point {
  const map = course.maps[resolveMapId(course, mapId)];
  if (!map) return { x: 0, y: 0 };
  let point = course.project.start.spawn;
  if ("x" in spawn) point = { x: spawn.x, y: spawn.y };
  else {
    const entrance = map.entrances?.find((entry) => entry.name === spawn.entrance);
    if (entrance) point = { x: entrance.x, y: entrance.y };
  }
  return { x: clamp(point.x, map.width - 1), y: clamp(point.y, map.height - 1) };
}

/** No effects reach the UI after abort, even if a host call settles later. */
export async function runPlayerEvent(
  event: EventJson, host: EventHost, ctx: RunContext, emit: (effects: RunResult["effects"]) => void,
): Promise<RunResult> {
  const result = await runEvent(event, host, ctx);
  if (ctx.signal.aborted) return { ...result, status: "aborted", effects: [] };
  emit(result.effects);
  return result;
}
