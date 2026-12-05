import { z } from "zod";

export const idSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "id 只能包含字母、数字、点、下划线和连字符，且最长 64 字符");
export const mediaIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/, "media-id 必须是安全的相对路径式标识")
  .refine((value) => !value.split("/").some((part) => !part || part === "." || part === ".."), "media-id 不得包含空路径段或 ..");
export const directionSchema = z.enum(["up", "down", "left", "right"]);
export const primitiveSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const projectSchema = z.object({
  editorSchema: z.literal(1),
  id: idSchema,
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "slug 必须是小写字母、数字或连字符"),
  title: z.string().trim().min(1).max(120),
  summary: z.string().max(2000).default(""),
  langs: z.array(z.string().min(2).max(32)).min(1),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/, "version 必须是 semver"),
  engine: z.object({ rpgjs: z.string().min(1), tiledmap: z.string().min(1) }).strict(),
  start: z.object({
    mapId: idSchema,
    spawn: z.object({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }).strict(),
    spawnDirection: directionSchema,
  }).strict(),
  maps: z.array(z.object({
    id: idSchema,
    name: z.string().min(1).max(120),
    file: z.string().regex(/^maps\/[a-z0-9][a-z0-9._-]*\.tmx$/, "地图文件必须位于 maps/ 且为 .tmx"),
    width: z.number().int().positive().max(200),
    height: z.number().int().positive().max(200),
    entrances: z.array(z.object({
      name: z.string().min(1).max(64),
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
    }).strict()).optional(),
  }).strict()).min(1),
  tilesets: z.array(z.object({
    id: idSchema,
    name: z.string().min(1).max(120),
    file: z.string().regex(/^tilesets\/[a-z0-9][a-z0-9._-]*\.tsx$/, "图块集文件必须位于 tilesets/ 且为 .tsx"),
    tileWidth: z.number().int().min(8).max(128),
    tileHeight: z.number().int().min(8).max(128),
    imageMediaId: mediaIdSchema.optional(),
  }).strict()),
  variables: z.array(z.object({
    key: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    default: primitiveSchema,
    description: z.string().max(500).optional(),
  }).strict()).optional(),
  quests: z.array(z.object({
    id: idSchema,
    name: z.string().min(1).max(120),
    steps: z.array(z.string().min(1).max(200)).min(1),
  }).strict()).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();

export type ProjectJson = z.infer<typeof projectSchema>;

export type Condition =
  | { kind: "var"; key: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: string | number | boolean | null }
  | { kind: "hasItem"; itemId: string; quantity?: number }
  | { kind: "questIs"; questId: string; step: number }
  | { kind: "all"; conditions: Condition[] }
  | { kind: "any"; conditions: Condition[] }
  | { kind: "not"; condition: Condition };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() => z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("var"), key: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]), value: primitiveSchema,
  }).strict(),
  z.object({ kind: z.literal("hasItem"), itemId: idSchema, quantity: z.number().int().positive().optional() }).strict(),
  z.object({ kind: z.literal("questIs"), questId: idSchema, step: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("all"), conditions: z.array(conditionSchema) }).strict(),
  z.object({ kind: z.literal("any"), conditions: z.array(conditionSchema) }).strict(),
  z.object({ kind: z.literal("not"), condition: conditionSchema }).strict(),
]));

export type EventBlock = { id: string } & (
  | { type: "dialog"; speaker?: string; text: string; position?: string; typewriter?: boolean }
  | { type: "choice"; prompt: string; options: Array<{ id: string; text: string; then: EventBlock[] }>; cancel?: EventBlock[] }
  | { type: "branch"; cond: Condition; then: EventBlock[]; else: EventBlock[] }
  | { type: "gate"; cond: Condition; denyDialog?: string }
  | { type: "wait"; ms: number }
  | { type: "variable"; key: string; op: "set" | "add" | "sub"; value: string | number | boolean | null }
  | { type: "quest"; questId: string; op: "start" | "advance" | "complete"; step?: number }
  | { type: "move"; target: "player" | string; route: Array<{ dir: "up" | "down" | "left" | "right"; steps: number }>; speed?: number }
  | { type: "teleport"; x: number; y: number; direction?: "up" | "down" | "left" | "right" }
  | { type: "changeMap"; mapId: string; spawn: { x: number; y: number } | { entrance: string } }
  | { type: "battle"; enemyId: string; onWin: EventBlock[]; onLose: EventBlock[] }
  | { type: "item"; op: "give" | "take" | "equip"; itemId: string; quantity?: number }
  | { type: "skill"; op: "learn" | "forget"; skillId: string }
  | { type: "bgm"; mediaId?: string; volume?: number; loop?: boolean }
  | { type: "sfx"; mediaId: string; volume?: number }
  | { type: "weather"; effect: "rain" | "snow" | "fog" | "cloud" | "rays" | "embers" | "ash" | "leaves" | "petals" | "fireflies" | "spores" | "sand" | "clear"; durationMs?: number; transitionMs?: number }
  | { type: "cinematic"; mode: "lock" | "unlock" | "pan"; to?: { x: number; y: number }; ms?: number }
  | { type: "challenge"; challengeId: string }
  | { type: "token"; challengeId: string; onSuccess: EventBlock[]; onFail: EventBlock[] }
  | { type: "complete"; goal?: string; message?: string }
);

const blockBase = { id: idSchema };
export const eventBlockSchema: z.ZodType<EventBlock> = z.lazy(() => z.discriminatedUnion("type", [
  z.object({ ...blockBase, type: z.literal("dialog"), speaker: z.string().max(120).optional(), text: z.string().min(1).max(4000), position: z.string().max(32).optional(), typewriter: z.boolean().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("choice"), prompt: z.string().min(1).max(1000), options: z.array(z.object({ id: idSchema, text: z.string().min(1).max(500), then: z.array(eventBlockSchema) }).strict()).min(1), cancel: z.array(eventBlockSchema).optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("branch"), cond: conditionSchema, then: z.array(eventBlockSchema), else: z.array(eventBlockSchema) }).strict(),
  z.object({ ...blockBase, type: z.literal("gate"), cond: conditionSchema, denyDialog: z.string().max(1000).optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("wait"), ms: z.number().int().min(0).max(60_000) }).strict(),
  z.object({ ...blockBase, type: z.literal("variable"), key: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/), op: z.enum(["set", "add", "sub"]), value: primitiveSchema }).strict(),
  z.object({ ...blockBase, type: z.literal("quest"), questId: idSchema, op: z.enum(["start", "advance", "complete"]), step: z.number().int().nonnegative().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("move"), target: z.string().min(1), route: z.array(z.object({ dir: directionSchema, steps: z.number().int().positive().max(100) }).strict()).min(1), speed: z.number().positive().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("teleport"), x: z.number().int().nonnegative(), y: z.number().int().nonnegative(), direction: directionSchema.optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("changeMap"), mapId: idSchema, spawn: z.union([z.object({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }).strict(), z.object({ entrance: z.string().min(1) }).strict()]) }).strict(),
  z.object({ ...blockBase, type: z.literal("battle"), enemyId: idSchema, onWin: z.array(eventBlockSchema), onLose: z.array(eventBlockSchema) }).strict(),
  z.object({ ...blockBase, type: z.literal("item"), op: z.enum(["give", "take", "equip"]), itemId: idSchema, quantity: z.number().int().positive().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("skill"), op: z.enum(["learn", "forget"]), skillId: idSchema }).strict(),
  z.object({ ...blockBase, type: z.literal("bgm"), mediaId: mediaIdSchema.optional(), volume: z.number().min(0).max(1).optional(), loop: z.boolean().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("sfx"), mediaId: mediaIdSchema, volume: z.number().min(0).max(1).optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("weather"), effect: z.enum(["rain", "snow", "fog", "cloud", "rays", "embers", "ash", "leaves", "petals", "fireflies", "spores", "sand", "clear"]), durationMs: z.number().int().positive().optional(), transitionMs: z.number().int().nonnegative().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("cinematic"), mode: z.enum(["lock", "unlock", "pan"]), to: z.object({ x: z.number(), y: z.number() }).strict().optional(), ms: z.number().int().positive().optional() }).strict(),
  z.object({ ...blockBase, type: z.literal("challenge"), challengeId: idSchema }).strict(),
  z.object({ ...blockBase, type: z.literal("token"), challengeId: idSchema, onSuccess: z.array(eventBlockSchema), onFail: z.array(eventBlockSchema) }).strict(),
  z.object({ ...blockBase, type: z.literal("complete"), goal: z.string().max(120).optional(), message: z.string().max(1000).optional() }).strict(),
]));

export const eventSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: z.string().min(1).max(120),
  trigger: z.discriminatedUnion("on", [
    z.object({ on: z.literal("action") }).strict(),
    z.object({ on: z.literal("touch"), once: z.boolean().optional() }).strict(),
    z.object({ on: z.literal("enterZone"), once: z.boolean().optional() }).strict(),
    z.object({ on: z.literal("autorun"), once: z.boolean().optional() }).strict(),
  ]),
  mode: z.enum(["shared", "scenario"]),
  blocks: z.array(eventBlockSchema).max(200),
}).strict();

export const goalSchema = z.object({
  id: idSchema,
  text: z.string().min(1).max(500),
  hint: z.string().max(1000).optional(),
  hidden: z.boolean().optional(),
  check: z.object({
    kind: z.enum(["source-regex", "source-not-regex", "output-contains", "output-regex", "exit-code", "file-exists", "command-stdout", "testcase"]),
    pattern: z.string().optional(),
    flags: z.string().optional(),
    value: z.unknown().optional(),
    path: z.string().optional(),
    command: z.string().optional(),
    expect: z.string().optional(),
    all: z.boolean().optional(),
    id: z.string().optional(),
  }).passthrough(),
}).strict();

export const challengeSchema = z.object({
  id: idSchema,
  title: z.string().min(1).max(160),
  description: z.string().max(20_000).default(""),
  lang: z.enum(["javascript", "python", "cpp", "shell", "java"]),
  mode: z.enum(["code", "term"]).default("code"),
  termMode: z.enum(["script", "explore"]).optional(),
  template: z.string().max(1_000_000).default(""),
  templates: z.partialRecord(z.enum(["javascript", "python", "cpp", "shell", "java"]), z.string().max(1_000_000)).optional(),
  presetFiles: z.record(z.string(), z.string()).default({}),
  token: z.string().max(2000).optional(),
  judge: idSchema.optional(),
  goals: z.array(goalSchema).default([]),
  requireAllGoals: z.boolean().default(false),
  hint: z.string().max(2000).optional(),
}).strict().refine((value) => value.judge !== undefined || (value.mode === "term" && value.termMode === "explore" && value.token !== undefined), "普通挑战必须声明 judge；无 judge 仅允许带 token 的 term/explore 关");

const oiJudgeSchema = z.object({
  id: idSchema,
  kind: z.literal("oi").default("oi"),
  cases: z.array(z.object({
    id: idSchema,
    name: z.string().min(1).max(160),
    stdin: z.string(),
    expected: z.string(),
    mode: z.enum(["exact", "eol", "ws", "regex-line", "numeric-tol"]).optional(),
    weight: z.number().finite().positive().optional(),
    tolerance: z.number().finite().nonnegative().optional(),
  }).strict()).min(1),
}).strict();

const scriptCaseSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(160),
  weight: z.number().finite().positive().optional(),
  call: z.object({ fn: z.string().min(1), args: z.array(z.unknown()).optional() }).strict().optional(),
  fire: z.string().min(1).optional(),
  emit: z.object({ signal: z.string().min(1), payload: z.unknown().optional() }).strict().optional(),
  world: z.record(z.string(), z.unknown()).optional(),
  dice: z.array(z.number()).optional(),
  choices: z.array(z.number().int()).optional(),
  expect: z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0, "脚本测试点至少需要一个 expect 断言"),
}).strict().refine((test) => [test.call, test.fire, test.emit].filter((run) => run !== undefined).length === 1, "脚本测试点必须且只能指定 call/fire/emit 之一");

const scriptJudgeSchema = z.object({
  id: idSchema,
  kind: z.literal("script"),
  init: z.record(z.string(), z.unknown()).default({}),
  catalog: z.record(z.string(), z.array(z.string())).optional(),
  requiredExports: z.array(z.string().min(1)).optional(),
  limits: z.object({
    steps: z.number().int().positive(),
    iterations: z.number().int().positive(),
    maxString: z.number().int().positive().optional(),
    maxList: z.number().int().positive().optional(),
    depth: z.number().int().positive().optional(),
  }).strict().optional(),
  cases: z.array(scriptCaseSchema).min(1),
}).strict();

export const judgeSchema = z.discriminatedUnion("kind", [oiJudgeSchema, scriptJudgeSchema]);
export const sealedJudgeSchema = z.intersection(judgeSchema, z.object({ sealed: z.literal(true) }).strict());

export const LICENSE_NAMES = [
  "CC0-1.0",
  "CC-BY-3.0", "CC-BY-4.0",
  "CC-BY-SA-3.0", "CC-BY-SA-4.0",
  "CC-BY-NC-3.0", "CC-BY-NC-4.0",
  "CC-BY-NC-SA-3.0", "CC-BY-NC-SA-4.0",
  "CC-BY-ND-3.0", "CC-BY-ND-4.0",
  "CC-BY-NC-ND-3.0", "CC-BY-NC-ND-4.0",
  "ARR",
] as const;

const LICENSE_DISPLAY_NAMES: Record<string, string> = {
  ARR: "All Rights Reserved",
};

/** Human-readable label for a license identifier; unknown or custom licenses are returned as-is. */
export function licenseDisplayName(license: string): string {
  return LICENSE_DISPLAY_NAMES[license] ?? license;
}

export const licenseSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  asset: mediaIdSchema.optional(),
  pack: idSchema.optional(),
  license: z.string().min(1).max(120),
  author: z.string().min(1).max(200),
  source: z.string().min(1).max(1000),
  evidence: z.string().max(2000).optional(),
  registeredAt: z.string().min(1),
}).strict().refine((value) => (value.asset === undefined) !== (value.pack === undefined), "许可必须且只能按 asset 或 pack 登记")
  .refine((value) => (LICENSE_NAMES as readonly string[]).includes(value.license) || Boolean(value.evidence), "自定义许可必须提供可核验 evidence");

export type LicenseEntry = z.infer<typeof licenseSchema>;
export type JudgeJson = z.infer<typeof judgeSchema>;
export type ChallengeJson = z.infer<typeof challengeSchema>;

export const mapModelSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: z.string().min(1).max(120),
  width: z.number().int().positive().max(200),
  height: z.number().int().positive().max(200),
  tileWidth: z.number().int().min(8).max(128),
  tileHeight: z.number().int().min(8).max(128),
  layers: z.array(z.object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    kind: z.enum(["tiles", "collision"]),
    visible: z.boolean(),
    opacity: z.number().min(0).max(1),
    data: z.array(z.union([z.number().int().min(0).max(1), z.object({ tilesetId: idSchema, tileKey: z.string().min(1) }).strict(), z.null()])),
  }).strict()),
  objects: z.array(z.object({
    id: idSchema,
    eventId: idSchema,
    kind: z.enum(["point", "zone"]),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  }).strict()),
}).strict();

export const tilesetModelSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: z.string().min(1).max(120),
  tileWidth: z.number().int().min(8).max(128),
  tileHeight: z.number().int().min(8).max(128),
  imageMediaId: mediaIdSchema.optional(),
  columns: z.number().int().positive().optional(),
  rows: z.number().int().positive().optional(),
  margin: z.number().int().nonnegative().optional(),
  spacing: z.number().int().nonnegative().optional(),
  tiles: z.array(z.object({
    tileKey: z.string().min(1).max(64),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    collision: z.boolean(),
  }).strict()),
}).strict();
