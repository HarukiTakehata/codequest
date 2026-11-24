/**
 * Pure RPGJS player data contract retained for the future dev-branch implementation.
 *
 * This file deliberately contains types only: no player engine, UI, routing or
 * RPGJS runtime dependencies. Event block types come from the shared pure
 * `@codequest/event-runtime` contract, while the challenge/judge shapes are the
 * classic OI contract reused verbatim.
 */
import type { Direction, EventJson, Point, Primitive, Spawn } from "@codequest/event-runtime";
import type { Challenge, JudgeConfig } from "../types";

/** A tile instance addressed by its owning tileset and the editor's stable tile key. */
export interface PlayerTileRef {
  tilesetId: string;
  tileKey: string;
}

/** Collision markers reuse the editor's 0/1 cell convention; null is an empty visual cell. */
export type PlayerCell = PlayerTileRef | 0 | 1 | null;

export interface PlayerTile {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collision?: boolean;
  /** Built-in placeholder colour; omitted for image-backed tiles. */
  color?: string;
  accent?: string;
}

export interface PlayerTileset {
  id: string;
  name: string;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  rows?: number;
  margin?: number;
  spacing?: number;
  /** Data URL or same-origin image URL. */
  image?: string;
  tiles: PlayerTile[];
}

export interface PlayerLayer {
  id: string;
  name: string;
  kind: "tiles" | "collision";
  visible: boolean;
  opacity: number;
  data: PlayerCell[];
}

export interface PlayerObject {
  id: string;
  eventId: string;
  kind: "point" | "zone";
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface PlayerMap {
  id: string;
  name: string;
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  layers: PlayerLayer[];
  objects: PlayerObject[];
  entrances?: Array<{ name: string; x: number; y: number }>;
}

export interface PlayerProject {
  id: string;
  slug: string;
  title: string;
  summary?: string;
  start: { mapId: string; spawn: Point; spawnDirection: Direction };
  variables?: Array<{ key: string; default: Primitive; description?: string }>;
}

/** Normalized course model shared by the future learner page and editor preview. */
export interface RpgjsPlayerCourse {
  project: PlayerProject;
  maps: Record<string, PlayerMap>;
  tilesets: Record<string, PlayerTileset>;
  events: EventJson[];
  challenges: Record<string, Challenge>;
  judges: Record<string, JudgeConfig>;
}

export type { Direction, EventJson, Point, Primitive, Spawn };
