/** Structural slices of RPGJS v5 public objects. No concrete class is imported. */
export interface RpgHostEntity {
  moveRoutes(routes: unknown[], options?: unknown): Promise<unknown> | unknown;
  /** RPGJS exposes `speed` as a getter/setter signal; adapters may omit it. */
  speed?: number;
}

export type RpgChoiceAnswer =
  { id?: string; text?: string; value?: string } | string | null | undefined;

export interface RpgHostPlayer extends RpgHostEntity {
  canMove: boolean;
  showText(msg: string, options?: {
    position?: string; typewriterEffect?: boolean; speaker?: string; autoClose?: boolean;
  }): Promise<unknown>;
  showChoices(msg: string, choices: Array<{ text: string; value: unknown }>, options?: unknown): Promise<RpgChoiceAnswer>;
  showInput(message: string, options?: unknown): Promise<string | number | null>;
  getVariable<T = unknown>(key: string): T | undefined;
  setVariable<T = unknown>(key: string, value: T): void;
  addItem(itemId: string, quantity?: number): unknown;
  removeItem(itemId: string, quantity?: number): unknown;
  equip(itemId: string, equip?: boolean | "auto"): void;
  learnSkill(skillId: string): unknown;
  forgetSkill(skillId: string): unknown;
  teleport(position: { x: number; y: number }): Promise<false | undefined>;
  changeDirection?(direction: unknown): void;
  changeMap(mapId: string, spawn?: { x: number; y: number; z?: number } | string): Promise<boolean>;
  playSound(soundId: string, options?: { volume?: number; loop?: boolean } | boolean): void;
  stopSound(soundId: string): void;
  cameraFollow(target: unknown, options?: unknown): void;
  getItem?(itemId: string): { quantity?: () => number } | undefined;
  x?(): number;
  y?(): number;
}

export interface RpgHostMap {
  setWeather(next: { effect?: string; durationMs?: number; transitionMs?: number }, options?: { sync?: boolean }): unknown;
  clearWeather(options?: { sync?: boolean }): void;
  getEvent?(id: string): RpgHostEntity | undefined;
}

/** Bridges keep DO accounting, sealed judging and battle rooms outside this adapter. */
export interface ChallengeBridge {
  open(challengeId: string): Promise<unknown> | unknown;
  /** The bridge owns the active challenge id set by `open`. */
  verifyToken(input: string | number): Promise<unknown> | unknown;
}

export interface TokenBridge {
  verifyToken(challengeId: string, input: string | number): Promise<unknown> | unknown;
}

export interface BattleBridge {
  start(enemyId: string): Promise<unknown> | unknown;
}

export interface CompletionBridge {
  complete(goal?: string): Promise<unknown> | unknown;
}

export interface RpgEventHostDeps {
  challengeBridge?: ChallengeBridge;
  tokenBridge?: TokenBridge;
  battleBridge?: BattleBridge;
  completionBridge?: CompletionBridge;
  resolveMoveTarget?: (target: string) => RpgHostEntity | undefined;
  cameraTarget?: unknown;
  onWarning?: (message: string) => void;
}

/** `enterZone` placement kept for the DO-room adapter (map.createShape / hitbox). */
export interface ZoneHitbox {
  x: number;
  y: number;
  width: number;
  height: number;
  hitbox?: { width?: number; height?: number };
}
