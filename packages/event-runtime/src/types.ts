/**
 * Teacher-authored event JSON contracts. Mirrors `src/lib/course-format.ts`
 * (zod schema) and `src/lib/editor/schema.ts` (block descriptors) without
 * importing either, so this package stays dependency-free and pure TS.
 */
export type Primitive = string | number | boolean | null;
export type Direction = "up" | "down" | "left" | "right";
export type TriggerName = "action" | "touch" | "enterZone" | "autorun";

export type Trigger =
  | { on: "action" }
  | { on: "touch"; once?: boolean }
  | { on: "enterZone"; once?: boolean }
  | { on: "autorun"; once?: boolean };

export type Condition =
  | { kind: "var"; key: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: Primitive }
  | { kind: "hasItem"; itemId: string; quantity?: number }
  | { kind: "questIs"; questId: string; step: number }
  | { kind: "all"; conditions: Condition[] }
  | { kind: "any"; conditions: Condition[] }
  | { kind: "not"; condition: Condition };

export type WeatherEffect =
  | "rain" | "snow" | "fog" | "cloud" | "rays" | "embers" | "ash"
  | "leaves" | "petals" | "fireflies" | "spores" | "sand" | "clear";

export interface MoveRouteStep { dir: Direction; steps: number }
export interface Point { x: number; y: number }
export type Spawn = { x: number; y: number } | { entrance: string };

export interface ChoiceOption {
  id: string;
  text: string;
  /** Schema-authoritative field. `blocks` is accepted as a legacy alias. */
  then: EventBlock[];
}

export type EventBlock = { id: string } & (
  | { type: "dialog"; speaker?: string; text: string; position?: string; typewriter?: boolean }
  | { type: "choice"; prompt: string; options: ChoiceOption[]; cancel?: EventBlock[] }
  | { type: "branch"; cond: Condition; then: EventBlock[]; else: EventBlock[] }
  | { type: "gate"; cond: Condition; denyDialog?: string }
  | { type: "wait"; ms: number }
  | { type: "variable"; key: string; op: "set" | "add" | "sub"; value: Primitive }
  | { type: "quest"; questId: string; op: "start" | "advance" | "complete"; step?: number }
  | { type: "move"; target: string; route: MoveRouteStep[]; speed?: number }
  | { type: "teleport"; x: number; y: number; direction?: Direction }
  | { type: "changeMap"; mapId: string; spawn: Spawn }
  | { type: "battle"; enemyId: string; onWin: EventBlock[]; onLose: EventBlock[] }
  | { type: "item"; op: "give" | "take" | "equip"; itemId: string; quantity?: number }
  | { type: "skill"; op: "learn" | "forget"; skillId: string }
  | { type: "bgm"; mediaId?: string; volume?: number; loop?: boolean }
  | { type: "sfx"; mediaId: string; volume?: number }
  | { type: "weather"; effect: WeatherEffect; durationMs?: number; transitionMs?: number }
  | { type: "cinematic"; mode: "lock" | "unlock" | "pan"; to?: Point; ms?: number }
  | { type: "challenge"; challengeId: string }
  | { type: "token"; challengeId: string; onSuccess: EventBlock[]; onFail: EventBlock[] }
  | { type: "complete"; goal?: string; message?: string }
);

export interface EventJson {
  schemaVersion: 1;
  id: string;
  name: string;
  trigger: Trigger;
  mode: "shared" | "scenario";
  blocks: EventBlock[];
}
