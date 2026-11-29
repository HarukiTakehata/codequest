export const EDITOR_LIMITS = {
  maxFiles: 200,
  maxProjectBytes: 24 * 1024 * 1024,
  maxTextFileBytes: 2 * 1024 * 1024,
  maxMediaBytes: 2 * 1024 * 1024,
  maxMediaRequestBytes: 2 * 1024 * 1024,
  maxMapWidth: 200,
  maxMapHeight: 200,
  minTileSize: 8,
  maxTileSize: 128,
  maxBlocksPerEvent: 200,
  maxBlockDepth: 8,
  maxBlocksPerMap: 500,
} as const;

export interface BlockField {
  name: string;
  kind: string;
  required: boolean;
  enum?: string[];
}

export interface BlockDescriptor {
  type: string;
  label: string;
  fields: BlockField[];
}

const field = (name: string, kind: string, required = false, values?: string[]): BlockField => ({
  name, kind, required, ...(values ? { enum: values } : {}),
});

export const BLOCK_DESCRIPTORS: BlockDescriptor[] = [
  { type: "dialog", label: "对话", fields: [field("speaker", "string"), field("text", "text", true), field("position", "string"), field("typewriter", "boolean")] },
  { type: "choice", label: "选项", fields: [field("prompt", "text", true), field("options", "blocks", true), field("cancel", "blocks")] },
  { type: "branch", label: "条件分支", fields: [field("cond", "condition", true), field("then", "blocks", true), field("else", "blocks", true)] },
  { type: "gate", label: "条件门控", fields: [field("cond", "condition", true), field("denyDialog", "text")] },
  { type: "wait", label: "等待", fields: [field("ms", "number", true)] },
  { type: "variable", label: "进度变量", fields: [field("key", "string", true), field("op", "enum", true, ["set", "add", "sub"]), field("value", "primitive", true)] },
  { type: "quest", label: "任务", fields: [field("questId", "id", true), field("op", "enum", true, ["start", "advance", "complete"]), field("step", "number")] },
  { type: "move", label: "移动路线", fields: [field("target", "id", true), field("route", "route", true), field("speed", "number")] },
  { type: "teleport", label: "同图传送", fields: [field("x", "number", true), field("y", "number", true), field("direction", "enum", false, ["up", "down", "left", "right"])] },
  { type: "changeMap", label: "切换地图", fields: [field("mapId", "id", true), field("spawn", "spawn", true)] },
  { type: "battle", label: "战斗", fields: [field("enemyId", "id", true), field("onWin", "blocks", true), field("onLose", "blocks", true)] },
  { type: "item", label: "物品", fields: [field("op", "enum", true, ["give", "take", "equip"]), field("itemId", "id", true), field("quantity", "number")] },
  { type: "skill", label: "技能", fields: [field("op", "enum", true, ["learn", "forget"]), field("skillId", "id", true)] },
  { type: "bgm", label: "背景音乐", fields: [field("mediaId", "id"), field("volume", "number"), field("loop", "boolean")] },
  { type: "sfx", label: "音效", fields: [field("mediaId", "id", true), field("volume", "number")] },
  { type: "weather", label: "天气", fields: [field("effect", "enum", true, ["rain", "snow", "fog", "cloud", "rays", "embers", "ash", "leaves", "petals", "fireflies", "spores", "sand", "clear"]), field("durationMs", "number"), field("transitionMs", "number")] },
  { type: "cinematic", label: "镜头控制", fields: [field("mode", "enum", true, ["lock", "unlock", "pan"]), field("to", "point"), field("ms", "number")] },
  { type: "challenge", label: "代码挑战", fields: [field("challengeId", "id", true)] },
  { type: "token", label: "令牌校验", fields: [field("challengeId", "id", true), field("onSuccess", "blocks", true), field("onFail", "blocks", true)] },
  { type: "complete", label: "完成信号", fields: [field("goal", "string"), field("message", "text")] },
];

export const DATABASE_TYPES = ["items", "skills", "classes", "states", "enemies"] as const;
export const ERROR_CODES = [
  "INVALID_REQUEST", "EDITOR_UNAUTHORIZED", "EDITOR_FORBIDDEN", "SCHEMA_VERSION_UNSUPPORTED",
  "PAYLOAD_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE", "VALIDATION_FAILED", "E_PATH_UNSAFE",
  "E_LICENSE_MISSING", "E_MEDIA_NOT_FOUND", "E_HASH_MISMATCH", "RATE_LIMITED", "INTERNAL_ERROR",
  "LEGACY_FORMAT_REMOVED", "PROJECT_MISSING", "PROJECT_INVALID", "START_MAP_MISSING",
  "SPAWN_BLOCKED", "TILESET_MISSING", "EVENT_REF_BROKEN", "CHALLENGE_JUDGE_MISMATCH",
  "CYCLIC_CHANGE_MAP", "BUDGET_EXCEEDED", "VERSION_CONFLICT", "STORAGE_UNAVAILABLE",
  "LICENSE_CONFLICT", "MEDIA_ID_CONFLICT", "COURSE_CONTENT_UNAVAILABLE", "COURSE_NOT_FOUND",
] as const;

export function editorSchema() {
  return {
    editorSchema: 1 as const,
    schemaVersion: "1.0.0",
    blocks: BLOCK_DESCRIPTORS,
    databaseTypes: DATABASE_TYPES,
    limits: EDITOR_LIMITS,
    errorCodes: ERROR_CODES,
  };
}
