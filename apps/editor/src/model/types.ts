/** v1 editor contracts, mirroring docs/编辑器设计.md appendix A. Pure TypeScript, no DOM APIs. */

export type Id = string;
export type Direction = "up" | "down" | "left" | "right";
export type TileRef = { tilesetId: Id; tileKey: string };
/** 0/1 are collision markers; null is an empty visual cell. */
export type Cell = TileRef | 0 | 1 | null;
export type Primitive = string | number | boolean | null;
export type EditorTool = "select" | "brush" | "eraser" | "rectangle" | "fill" | "collision" | "event" | "zone";

export interface ProjectJson {
  editorSchema: 1;
  id: Id;
  slug: string;
  title: string;
  summary: string;
  langs: string[];
  difficulty: "beginner" | "intermediate" | "advanced";
  version: string;
  engine: { rpgjs: string; tiledmap: string };
  start: { mapId: Id; spawn: { x: number; y: number }; spawnDirection: Direction };
  maps: MapMeta[];
  tilesets: TilesetMeta[];
  variables?: VariableDef[];
  quests?: QuestDef[];
  createdAt: string;
  updatedAt: string;
}

export interface MapMeta {
  id: Id;
  name: string;
  file: string;
  width: number;
  height: number;
  entrances?: Array<{ name: string; x: number; y: number }>;
}

export interface TilesetMeta {
  id: Id;
  name: string;
  file: string;
  tileWidth: number;
  tileHeight: number;
  imageMediaId?: Id;
}

export interface MapLayer {
  id: string;
  name: string;
  kind: "tiles" | "collision";
  visible: boolean;
  opacity: number;
  data: Cell[];
}

export interface MapObject {
  id: Id;
  eventId: Id;
  kind: "point" | "zone";
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface EditorMap {
  schemaVersion: 1;
  id: Id;
  name: string;
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  layers: MapLayer[];
  objects: MapObject[];
}

export interface EditorTileset {
  schemaVersion: 1;
  id: Id;
  name: string;
  tileWidth: number;
  tileHeight: number;
  imageMediaId?: Id;
  columns?: number;
  rows?: number;
  margin?: number;
  spacing?: number;
  tiles: Array<{ tileKey: string; x: number; y: number; collision: boolean }>;
}

export interface VariableDef { key: string; default: Primitive; description?: string }
export interface QuestDef { id: Id; name: string; steps: string[] }

export type Trigger =
  | { on: "action" }
  | { on: "touch"; once?: boolean }
  | { on: "enterZone"; once?: boolean }
  | { on: "autorun"; once?: boolean };

export type Condition =
  | { kind: "var"; key: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: Primitive }
  | { kind: "hasItem"; itemId: Id; quantity?: number }
  | { kind: "questIs"; questId: Id; step: number }
  | { kind: "all"; conditions: Condition[] }
  | { kind: "any"; conditions: Condition[] }
  | { kind: "not"; condition: Condition };

export type EventBlock = { id: Id } & (
  | { type: "dialog"; speaker?: string; text: string; position?: string; typewriter?: boolean }
  | { type: "choice"; prompt: string; options: Array<{ id: Id; text: string; then: EventBlock[] }>; cancel?: EventBlock[] }
  | { type: "branch"; cond: Condition; then: EventBlock[]; else: EventBlock[] }
  | { type: "gate"; cond: Condition; denyDialog?: string }
  | { type: "wait"; ms: number }
  | { type: "variable"; key: string; op: "set" | "add" | "sub"; value: Primitive }
  | { type: "quest"; questId: Id; op: "start" | "advance" | "complete"; step?: number }
  | { type: "move"; target: "player" | Id; route: Array<{ dir: Direction; steps: number }>; speed?: number }
  | { type: "teleport"; x: number; y: number; direction?: Direction }
  | { type: "changeMap"; mapId: Id; spawn: { x: number; y: number } | { entrance: string } }
  | { type: "battle"; enemyId: Id; onWin: EventBlock[]; onLose: EventBlock[] }
  | { type: "item"; op: "give" | "take" | "equip"; itemId: Id; quantity?: number }
  | { type: "skill"; op: "learn" | "forget"; skillId: Id }
  | { type: "bgm"; mediaId?: Id; volume?: number; loop?: boolean }
  | { type: "sfx"; mediaId: Id; volume?: number }
  | { type: "weather"; effect: WeatherEffect; durationMs?: number; transitionMs?: number }
  | { type: "cinematic"; mode: "lock" | "unlock" | "pan"; to?: { x: number; y: number }; ms?: number }
  | { type: "challenge"; challengeId: Id }
  | { type: "token"; challengeId: Id; onSuccess: EventBlock[]; onFail: EventBlock[] }
  | { type: "complete"; goal?: string; message?: string }
);

export type WeatherEffect =
  | "rain" | "snow" | "fog" | "cloud" | "rays" | "embers" | "ash" | "leaves"
  | "petals" | "fireflies" | "spores" | "sand" | "clear";

export type EventBlockType = EventBlock["type"];

export interface EventFile {
  schemaVersion: 1;
  id: Id;
  name: string;
  trigger: Trigger;
  mode: "shared" | "scenario";
  blocks: EventBlock[];
}

export interface LicenseEntry {
  schemaVersion: 1;
  id: Id;
  asset?: Id;
  pack?: Id;
  license: string;
  author: string;
  source: string;
  evidence?: string;
  registeredAt: string;
}

export interface MediaPack {
  id: Id; name: string; license: string; source: string; homepage?: string; zipSha256?: string;
}
export interface MediaAsset {
  id: Id;
  kind: "tile" | "tilesheet" | "ui" | "audio" | "font";
  path: string;
  mime: string;
  width?: number;
  height?: number;
  sha256: string;
  pack: Id;
  license: string;
  tags: string[];
  atlas?: { sheet: string; x: number; y: number; w: number; h: number };
}
export type AssetKind = MediaAsset["kind"];
export interface MediaIndex { version: 1; generatedAt: string; packs: MediaPack[]; assets: MediaAsset[] }

export interface ValidationIssue {
  code: string;
  severity: "error" | "warning" | "info";
  path: string;
  jsonPath?: string;
  message: string;
  hint?: string;
  docUrl?: string;
}

/** Files are stored as text so the bundle maps 1:1 onto the course directory contract. */
export interface EditorBundle {
  project: ProjectJson;
  maps: Record<Id, EditorMap>;
  tilesets: Record<Id, EditorTileset>;
  files: Record<string, string>;
}

export type PatchOp = "replace" | "insert" | "remove" | "removeKey" | "restoreKey";
export interface Patch {
  op: PatchOp;
  /** Full path to the target value (or to the key for removeKey/restoreKey). */
  path: string;
  /** Optional explicit object key for removeKey/restoreKey; overrides the decoded last path segment. */
  key?: string | number;
  before?: unknown;
  after?: unknown;
}
export interface HistoryEntry { label: string; patches: Patch[]; mergeKey?: string }

export interface DraftRecord {
  schema: 1;
  draftId: string;
  bundle: EditorBundle;
  ui?: Record<string, unknown>;
  savedAt: string;
}

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_MAP_DIMENSION = 200;
export const MIN_TILE_SIZE = 8;
export const MAX_TILE_SIZE = 128;
export const MAX_BLOCKS_PER_EVENT = 200;
export const MAX_BLOCKS_PER_MAP = 500;
export const MAX_EVENT_DEPTH = 8;
export const HISTORY_LIMIT = 100;
export const AUTOSAVE_DELAY = 800;
export const PLACEHOLDER_TILESET_ID = "placeholder";

export function isId(value: unknown): value is Id {
  return typeof value === "string" && ID_PATTERN.test(value);
}
/** Accepts unknown so imported/draft data can be validated before it reaches a renderer. */
export function isTileRef(cell: unknown): cell is TileRef {
  return typeof cell === "object" && cell !== null
    && typeof (cell as { tilesetId?: unknown }).tilesetId === "string"
    && typeof (cell as { tileKey?: unknown }).tileKey === "string";
}
export function isPrimitive(value: unknown): value is Primitive {
  return value === null || typeof value === "string" || typeof value === "boolean"
    || (typeof value === "number" && Number.isFinite(value));
}
