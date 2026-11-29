import {
  MAX_BLOCKS_PER_EVENT, MAX_EVENT_DEPTH, isId, isPrimitive,
  type Condition, type EventBlock, type EventBlockType, type EventFile,
} from "./types";

export type FieldKind = "text" | "number" | "boolean" | "select" | "id" | "media" | "primitive" | "condition" | "blocks" | "options" | "route" | "spawn" | "point";

export interface FieldDescriptor {
  name: string;
  kind: FieldKind;
  required?: boolean;
  enum?: string[];
  default?: unknown;
}
export interface BlockDescriptor { type: EventBlockType; label: string; hint: string; fields: FieldDescriptor[] }

const cond: Condition = { kind: "var", key: "flag", op: "eq", value: 1 };
const emptyCondition = (): Condition => ({ ...cond });

function field(name: string, kind: FieldKind, required = false, extras: Partial<FieldDescriptor> = {}): FieldDescriptor {
  return { name, kind, required, ...extras };
}

export const BLOCK_DESCRIPTORS: Record<EventBlockType, BlockDescriptor> = {
  dialog: { type: "dialog", label: "对话", hint: "显示一段 NPC 对话", fields: [field("speaker", "text"), field("text", "text", true, { default: "你好，旅行者。" }), field("position", "text"), field("typewriter", "boolean")] },
  choice: { type: "choice", label: "选项", hint: "让玩家从多个回答中选择", fields: [field("prompt", "text", true, { default: "选择回答" }), field("options", "options", true, { default: [{ id: "yes", text: "好的", then: [] }] }), field("cancel", "blocks")] },
  branch: { type: "branch", label: "条件分支", hint: "按条件执行其中一支", fields: [field("cond", "condition", true, { default: emptyCondition() }), field("then", "blocks", true, { default: [] }), field("else", "blocks", true, { default: [] })] },
  gate: { type: "gate", label: "门控", hint: "条件不满足时中止事件", fields: [field("cond", "condition", true, { default: emptyCondition() }), field("denyDialog", "text")] },
  wait: { type: "wait", label: "等待", hint: "等待一段有限时间", fields: [field("ms", "number", true, { default: 500 })] },
  variable: { type: "variable", label: "进度变量", hint: "设置、增加或减少变量", fields: [field("key", "text", true, { default: "flag" }), field("op", "select", true, { enum: ["set", "add", "sub"], default: "set" }), field("value", "primitive", true, { default: 1 })] },
  quest: { type: "quest", label: "任务", hint: "开始、推进或完成任务", fields: [field("questId", "id", true, { default: "quest-first" }), field("op", "select", true, { enum: ["start", "advance", "complete"], default: "start" }), field("step", "number")] },
  teleport: { type: "teleport", label: "传送", hint: "传送到当前地图的格子", fields: [field("x", "number", true, { default: 1 }), field("y", "number", true, { default: 1 }), field("direction", "select", true, { enum: ["up", "down", "left", "right"], default: "down" })] },
  changeMap: { type: "changeMap", label: "切换地图", hint: "进入另一张地图", fields: [field("mapId", "id", true, { default: "map-001" }), field("spawn", "spawn", true, { default: { x: 1, y: 1 } })] },
  challenge: { type: "challenge", label: "代码挑战", hint: "打开挑战界面并等待判定", fields: [field("challengeId", "id", true, { default: "ch-first" })] },
  token: { type: "token", label: "令牌校验", hint: "校验挑战令牌，不保存明文答案", fields: [field("challengeId", "id", true, { default: "ch-first" }), field("onSuccess", "blocks", true, { default: [] }), field("onFail", "blocks", true, { default: [] })] },
  complete: { type: "complete", label: "完成课程", hint: "发送幂等的完成信号", fields: [field("goal", "text"), field("message", "text")] },
  bgm: { type: "bgm", label: "背景音乐", hint: "播放音乐；留空表示停止", fields: [field("mediaId", "media"), field("volume", "number"), field("loop", "boolean")] },
  sfx: { type: "sfx", label: "音效", hint: "播放一个音效", fields: [field("mediaId", "media", true, { default: "media-sfx" }), field("volume", "number")] },
  move: { type: "move", label: "移动路线", hint: "沿路线移动角色（完整版接入）", fields: [field("target", "text", true, { default: "player" }), field("route", "route", true, { default: [{ dir: "down", steps: 1 }] }), field("speed", "number")] },
  battle: { type: "battle", label: "战斗", hint: "战斗适配器（完整版接入）", fields: [field("enemyId", "id", true, { default: "enemy-1" }), field("onWin", "blocks", true, { default: [] }), field("onLose", "blocks", true, { default: [] })] },
  item: { type: "item", label: "物品", hint: "给予、移除或装备物品（完整版接入）", fields: [field("op", "select", true, { enum: ["give", "take", "equip"], default: "give" }), field("itemId", "id", true, { default: "item-1" }), field("quantity", "number")] },
  skill: { type: "skill", label: "技能", hint: "学习或遗忘技能（完整版接入）", fields: [field("op", "select", true, { enum: ["learn", "forget"], default: "learn" }), field("skillId", "id", true, { default: "skill-1" })] },
  weather: { type: "weather", label: "天气", hint: "设置或清除天气（完整版接入）", fields: [field("effect", "select", true, { enum: ["rain", "snow", "fog", "cloud", "rays", "embers", "ash", "leaves", "petals", "fireflies", "spores", "sand", "clear"], default: "rain" }), field("durationMs", "number"), field("transitionMs", "number")] },
  cinematic: { type: "cinematic", label: "过场", hint: "锁定输入或平移镜头（完整版接入）", fields: [field("mode", "select", true, { enum: ["lock", "unlock", "pan"], default: "lock" }), field("to", "point"), field("ms", "number")] },
};

export const BLOCK_TYPES = Object.keys(BLOCK_DESCRIPTORS) as EventBlockType[];
export const CORE_BLOCK_TYPES: EventBlockType[] = ["dialog", "choice", "branch", "gate", "wait", "variable", "quest", "teleport", "changeMap", "challenge", "token", "complete", "bgm", "sfx"];

function copy<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)) as T;
}

export function createBlock(type: EventBlockType, id: string): EventBlock {
  const fields = BLOCK_DESCRIPTORS[type]?.fields ?? [];
  const values: Record<string, unknown> = { id, type };
  for (const item of fields) if (item.default !== undefined) values[item.name] = copy(item.default);
  return values as EventBlock;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateCondition(value: unknown, depth: number, errors: string[]): void {
  if (depth > MAX_EVENT_DEPTH) { errors.push("condition nesting exceeds 8"); return; }
  if (!isRecord(value)) { errors.push("condition must be an object"); return; }
  switch (value.kind) {
    case "var":
      if (typeof value.key !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(value.key)) errors.push("condition key is invalid");
      if (!["eq", "ne", "gt", "gte", "lt", "lte"].includes(String(value.op))) errors.push("condition op is invalid");
      if (!isPrimitive(value.value)) errors.push("condition value must be a primitive");
      break;
    case "hasItem":
      if (!isId(value.itemId)) errors.push("condition itemId is invalid");
      break;
    case "questIs":
      if (!isId(value.questId) || !Number.isInteger(value.step)) errors.push("condition questIs is invalid");
      break;
    case "all":
    case "any":
      if (!Array.isArray(value.conditions)) errors.push("condition group is invalid");
      else value.conditions.forEach((child) => validateCondition(child, depth + 1, errors));
      break;
    case "not":
      validateCondition(value.condition, depth + 1, errors);
      break;
    default:
      errors.push(`unknown condition kind: ${String(value.kind)}`);
  }
}

function validateBlockList(blocks: unknown, depth: number, ids: Set<string>, errors: string[]): void {
  if (!Array.isArray(blocks)) { errors.push("blocks must be an array"); return; }
  if (depth > MAX_EVENT_DEPTH) { errors.push("block nesting exceeds 8"); return; }
  for (const raw of blocks) {
    if (!isRecord(raw)) { errors.push("block must be an object"); continue; }
    const id = String(raw.id ?? "");
    if (!isId(id)) errors.push(`invalid block id: ${id}`);
    if (ids.has(id)) errors.push(`duplicate block id: ${id}`);
    ids.add(id);
    const type = String(raw.type ?? "") as EventBlockType;
    const descriptor = BLOCK_DESCRIPTORS[type];
    if (!descriptor) { errors.push(`unknown block type: ${type}`); continue; }
    for (const item of descriptor.fields) {
      const value = raw[item.name];
      if (item.required && (value === undefined || value === null || value === "")) errors.push(`${type}.${item.name} is required`);
      if (item.enum && value !== undefined && !item.enum.includes(String(value))) errors.push(`${type}.${item.name} has an unsupported value`);
      if (item.kind === "number" && value !== undefined && !Number.isFinite(Number(value))) errors.push(`${type}.${item.name} must be a number`);
      if (item.kind === "primitive" && !isPrimitive(value)) errors.push(`${type}.${item.name} must be a primitive`);
      if (item.kind === "blocks" && value !== undefined) validateBlockList(value, depth + 1, ids, errors);
      if (item.kind === "condition" && value !== undefined) validateCondition(value, depth + 1, errors);
      if (item.kind === "options" && value !== undefined) {
        if (!Array.isArray(value)) errors.push(`${type}.options must be an array`);
        else for (const option of value) {
          if (!isRecord(option) || !isId(String(option.id ?? "")) || typeof option.text !== "string") errors.push(`${type}.option is invalid`);
          else validateBlockList(option.then, depth + 1, ids, errors);
        }
      }
    }
    if (type === "wait" && Number(raw.ms) > 60_000) errors.push("wait exceeds 60000ms");
    if (type === "cinematic" && raw.mode === "pan" && (!isRecord(raw.to) || !Number.isFinite(Number(raw.to.x)) || !Number.isFinite(Number(raw.to.y)) || !Number.isFinite(Number(raw.ms)))) errors.push("cinematic pan requires to and ms");
    if (type === "token" && typeof raw.token === "string") errors.push("token must not contain plaintext answers");
  }
}

export function validateEventFile(event: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(event)) return ["event must be an object"];
  if (event.schemaVersion !== 1) errors.push("unsupported event schemaVersion");
  if (!isId(String(event.id ?? ""))) errors.push("invalid event id");
  if (typeof event.name !== "string" || !event.name.trim()) errors.push("event name is required");
  const trigger = event.trigger;
  if (!isRecord(trigger) || !["action", "touch", "enterZone", "autorun"].includes(String(trigger.on))) errors.push("invalid trigger");
  if (!Array.isArray(event.blocks)) errors.push("event blocks must be an array");
  else if (event.blocks.length > MAX_BLOCKS_PER_EVENT) errors.push("event exceeds 200 blocks");
  if (!Array.isArray(event.blocks)) return errors;
  const ids = new Set<string>();
  validateBlockList(event.blocks, 0, ids, errors);
  return errors;
}

export function parseEventFile(text: string): EventFile {
  const parsed: unknown = JSON.parse(text);
  const errors = validateEventFile(parsed);
  if (errors.length) throw new Error(errors.join("; "));
  return parsed as EventFile;
}

export function serializeEventFile(event: EventFile): string {
  const errors = validateEventFile(event);
  if (errors.length) throw new Error(errors.join("; "));
  return JSON.stringify(event, null, 2);
}

export function allBlocks(event: EventFile): EventBlock[] {
  const result: EventBlock[] = [];
  const visit = (blocks: EventBlock[]) => {
    for (const block of blocks) {
      result.push(block);
      const record = block as unknown as Record<string, unknown>;
      for (const key of ["then", "else", "cancel", "onWin", "onLose", "onSuccess", "onFail"]) {
        if (Array.isArray(record[key])) visit(record[key] as EventBlock[]);
      }
      if (Array.isArray(record.options)) for (const option of record.options as Array<{ then?: EventBlock[] }>) if (Array.isArray(option.then)) visit(option.then);
    }
  };
  visit(event.blocks);
  return result;
}

export interface ScriptLine { depth: number; text: string }

const LABELS: Record<string, { zh: string; en: string }> = {
  dialog: { zh: "对话", en: "Dialog" }, choice: { zh: "选项", en: "Choice" }, branch: { zh: "条件分支", en: "Branch" },
  gate: { zh: "门控", en: "Gate" }, wait: { zh: "等待", en: "Wait" }, variable: { zh: "变量", en: "Variable" },
  quest: { zh: "任务", en: "Quest" }, move: { zh: "移动", en: "Move" }, teleport: { zh: "传送", en: "Teleport" },
  changeMap: { zh: "切换地图", en: "Change map" }, battle: { zh: "战斗", en: "Battle" }, item: { zh: "物品", en: "Item" },
  skill: { zh: "技能", en: "Skill" }, bgm: { zh: "背景音乐", en: "BGM" }, sfx: { zh: "音效", en: "SFX" },
  weather: { zh: "天气", en: "Weather" }, cinematic: { zh: "过场", en: "Cinematic" }, challenge: { zh: "代码挑战", en: "Challenge" },
  token: { zh: "令牌校验", en: "Token" }, complete: { zh: "完成", en: "Complete" },
};

export function scriptPreview(event: EventFile, lang: "zh" | "en" = "zh"): ScriptLine[] {
  const lines: ScriptLine[] = [];
  const label = (type: string) => LABELS[type]?.[lang] ?? type;
  const conditionText = (cond: Condition | undefined): string => {
    if (!cond) return lang === "zh" ? "条件缺失" : "missing condition";
    if (cond.kind === "var") return `${cond.key} ${cond.op} ${String(cond.value)}`;
    if (cond.kind === "hasItem") return `${lang === "zh" ? "持有物品" : "has item"} ${cond.itemId}`;
    if (cond.kind === "questIs") return `${lang === "zh" ? "任务阶段" : "quest"} ${cond.questId}=${cond.step}`;
    if (cond.kind === "not") return `!${conditionText(cond.condition)}`;
    return cond.conditions.map(conditionText).join(cond.kind === "all" ? " 且 " : " 或 ");
  };
  const visit = (blocks: EventBlock[], depth: number) => {
    for (const block of blocks) {
      const record = block as unknown as Record<string, unknown>;
      const name = label(block.type);
      switch (block.type) {
        case "dialog": lines.push({ depth, text: `${name}${record.speaker ? ` · ${String(record.speaker)}` : ""}：“${String(record.text ?? "")}”` }); break;
        case "choice":
          lines.push({ depth, text: `${name}：${String(record.prompt ?? "")}` });
          for (const option of (record.options ?? []) as Array<{ text: string; then: EventBlock[] }>) {
            lines.push({ depth: depth + 1, text: `→ ${option.text}` });
            visit(option.then, depth + 2);
          }
          break;
        case "branch":
          lines.push({ depth, text: `${name}？${conditionText(record.cond as Condition)}` });
          lines.push({ depth: depth + 1, text: lang === "zh" ? "成立" : "then" }); visit((record.then ?? []) as EventBlock[], depth + 2);
          lines.push({ depth: depth + 1, text: lang === "zh" ? "否则" : "else" }); visit((record.else ?? []) as EventBlock[], depth + 2);
          break;
        case "token":
          lines.push({ depth, text: `${name}：${String(record.challengeId ?? "")}` });
          lines.push({ depth: depth + 1, text: lang === "zh" ? "成功" : "success" }); visit((record.onSuccess ?? []) as EventBlock[], depth + 2);
          lines.push({ depth: depth + 1, text: lang === "zh" ? "失败" : "fail" }); visit((record.onFail ?? []) as EventBlock[], depth + 2);
          break;
        case "battle":
          lines.push({ depth, text: `${name}：${String(record.enemyId ?? "")}` });
          lines.push({ depth: depth + 1, text: lang === "zh" ? "胜利" : "win" }); visit((record.onWin ?? []) as EventBlock[], depth + 2);
          lines.push({ depth: depth + 1, text: lang === "zh" ? "失败" : "lose" }); visit((record.onLose ?? []) as EventBlock[], depth + 2);
          break;
        case "gate": lines.push({ depth, text: `${name}？${conditionText(record.cond as Condition)}${record.denyDialog ? ` · ${String(record.denyDialog)}` : ""}` }); break;
        case "wait": lines.push({ depth, text: `${name} ${String(record.ms ?? 0)}ms` }); break;
        case "variable": lines.push({ depth, text: `${name} ${String(record.key)} ${String(record.op)} ${String(record.value)}` }); break;
        case "quest": lines.push({ depth, text: `${name} ${String(record.op)} ${String(record.questId)}` }); break;
        case "changeMap": lines.push({ depth, text: `${name} → ${String(record.mapId)}` }); break;
        case "teleport": lines.push({ depth, text: `${name} → (${String(record.x)}, ${String(record.y)})` }); break;
        case "bgm": lines.push({ depth, text: `${name}${record.mediaId ? `：${String(record.mediaId)}` : lang === "zh" ? "：停止" : ": stop"}` }); break;
        case "complete": lines.push({ depth, text: `${name}${record.message ? `：${String(record.message)}` : ""}` }); break;
        default: lines.push({ depth, text: `${name}${record.challengeId ? `：${String(record.challengeId)}` : record.mediaId ? `：${String(record.mediaId)}` : record.itemId ? `：${String(record.itemId)}` : record.skillId ? `：${String(record.skillId)}` : record.enemyId ? `：${String(record.enemyId)}` : ""}` });
      }
    }
  };
  lines.push({ depth: 0, text: `${label("event") ?? (lang === "zh" ? "事件" : "Event")}：${event.name}` });
  lines.push({ depth: 0, text: `${lang === "zh" ? "触发方式" : "Trigger"}：${String(event.trigger.on)}` });
  visit(event.blocks, 0);
  return lines;
}

LABELS.event = { zh: "事件", en: "Event" };
