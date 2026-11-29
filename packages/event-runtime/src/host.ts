import type { Direction, MoveRouteStep, Point, Primitive, Spawn, WeatherEffect } from "./types.js";

export type ChoiceAnswer = string | { id?: string; value?: string; text?: string } | null | undefined;

/** Every method is asynchronous so a Durable Object adapter can await client round-trips. */
export interface EventHost {
  showText(text: string, options?: { speaker?: string; position?: string; typewriter?: boolean }): Promise<unknown>;
  showChoices(prompt: string, choices: Array<{ id: string; text: string }>, options?: { cancellable?: boolean }): Promise<ChoiceAnswer>;
  showInput(prompt: string): Promise<string | number | null | undefined>;
  getVariable(key: string): Promise<unknown>;
  setVariable(key: string, value: Primitive): Promise<unknown>;
  giveItem(itemId: string, quantity: number): Promise<unknown>;
  takeItem(itemId: string, quantity: number): Promise<unknown>;
  learnSkill(skillId: string): Promise<unknown>;
  movePlayer(route: MoveRouteStep[], speed?: number): Promise<unknown>;
  moveEvent(target: string, route: MoveRouteStep[], speed?: number): Promise<unknown>;
  teleport(position: { x: number; y: number; direction?: Direction }): Promise<unknown>;
  changeMap(mapId: string, spawn: Spawn): Promise<unknown>;
  startBattle(enemyId: string): Promise<unknown>;
  playBgm(mediaId: string, options?: { volume?: number; loop?: boolean }): Promise<unknown>;
  stopBgm(): Promise<unknown>;
  playSfx(mediaId: string, options?: { volume?: number }): Promise<unknown>;
  setWeather(state: { effect: WeatherEffect; durationMs?: number; transitionMs?: number }): Promise<unknown>;
  lockInput(): Promise<unknown>;
  unlockInput(): Promise<unknown>;
  panCamera(to: Point, ms: number): Promise<unknown>;
  openChallenge(challengeId: string): Promise<unknown>;
  verifyToken(challengeId: string, input: string | number): Promise<unknown>;
  complete(signal: { goal?: string; message?: string }): Promise<unknown>;

  /** Capability hooks. When absent, the matching block op fails with HOST_CAPABILITY_MISSING. */
  equipItem?(itemId: string): Promise<unknown>;
  forgetSkill?(skillId: string): Promise<unknown>;
  /** Fallback reads use the variable namespaces `item:<id>` and `quest:<id>`. */
  getItemQuantity?(itemId: string): Promise<unknown>;
  getQuestStep?(questId: string): Promise<unknown>;
}

export interface RunLimits {
  maxSteps: number;
  maxDepth: number;
  maxStringLength: number;
  maxWaitMs: number;
  maxBlocks: number;
}

export const DEFAULT_LIMITS: RunLimits = {
  maxSteps: 200,
  maxDepth: 8,
  maxStringLength: 4000,
  maxWaitMs: 60_000,
  maxBlocks: 200,
};

export interface RunClock { sleep(ms: number): Promise<void> }
export const immediateClock: RunClock = { sleep: () => Promise.resolve() };

export interface RunContext {
  signal: AbortSignal;
  clock: RunClock;
  limits?: Partial<RunLimits>;
}

/** One ordered, assertable record. `result` is omitted when the host returns undefined. */
export interface EffectRecord {
  blockId: string;
  type: string;
  op: string;
  path: string;
  args: Record<string, unknown>;
  result?: unknown;
}

export interface RunError {
  code: string;
  message: string;
  blockId?: string;
  path?: string;
}

export interface RunResult {
  status: "completed" | "aborted" | "failed";
  executed: string[];
  effects: EffectRecord[];
  error?: RunError;
  blockedBy?: string;
  skipped?: "already-ran";
  waitedMs?: number;
}
