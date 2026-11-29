import type { RunLimits } from "./host.js";
import { arr, bool, fail, id, int, isObject, key, keys, mediaId, num, obj, oneOf, point, primitive, str } from "./guards.js";
import { validateCondition } from "./validate-condition.js";
import type { EventBlock } from "./types.js";

const BLOCK_TYPES = [
  "dialog", "choice", "branch", "gate", "wait", "variable", "quest", "move", "teleport",
  "changeMap", "battle", "item", "skill", "bgm", "sfx", "weather", "cinematic",
  "challenge", "token", "complete",
] as const;
const DIRECTIONS = ["up", "down", "left", "right"] as const;
const WEATHER = [
  "rain", "snow", "fog", "cloud", "rays", "embers", "ash", "leaves",
  "petals", "fireflies", "spores", "sand", "clear",
] as const;

export function validateBlock(
  raw: unknown, path: string, depth: number, limits: RunLimits,
  counter: { value: number }, seen: WeakSet<object>,
): EventBlock {
  if (depth > limits.maxDepth) fail("LIMIT_DEPTH", `块嵌套超过 ${limits.maxDepth} 层`, path);
  if (!isObject(raw)) fail("INVALID_FIELD", "事件块必须是对象", path);
  if (seen.has(raw)) fail("CYCLIC_EVENT", "事件块树存在循环引用", path);
  seen.add(raw);
  try {
    counter.value += 1;
    const blockId = id(raw.id, `${path}.id`);
    if (typeof raw.type !== "string" || !BLOCK_TYPES.includes(raw.type as (typeof BLOCK_TYPES)[number])) {
      fail("UNKNOWN_BLOCK", `未知事件块 ${String(raw.type)}`, `${path}.type`, blockId);
    }
    const type = raw.type as (typeof BLOCK_TYPES)[number];
    switch (type) {
      case "dialog": {
        keys(raw, ["id", "type", "speaker", "text", "position", "typewriter"], path);
        return { id: blockId, type, text: str(raw.text, `${path}.text`, 1, 4000),
          ...(raw.speaker !== undefined ? { speaker: str(raw.speaker, `${path}.speaker`, 0, 120) } : {}),
          ...(raw.position !== undefined ? { position: str(raw.position, `${path}.position`, 0, 32) } : {}),
          ...(raw.typewriter !== undefined ? { typewriter: bool(raw.typewriter, `${path}.typewriter`) } : {}) };
      }
      case "gate": {
        keys(raw, ["id", "type", "cond", "denyDialog"], path);
        return { id: blockId, type, cond: validateCondition(raw.cond, `${path}.cond`, 1, limits, seen),
          ...(raw.denyDialog !== undefined ? { denyDialog: str(raw.denyDialog, `${path}.denyDialog`, 0, 1000) } : {}) };
      }
      case "wait": {
        keys(raw, ["id", "type", "ms"], path);
        return { id: blockId, type, ms: int(raw.ms, `${path}.ms`, 0, 60_000) };
      }
      case "variable": {
        keys(raw, ["id", "type", "key", "op", "value"], path);
        return { id: blockId, type, key: key(raw.key, `${path}.key`),
          op: oneOf(raw.op, `${path}.op`, ["set", "add", "sub"] as const), value: primitive(raw.value, `${path}.value`) };
      }
      case "quest": {
        keys(raw, ["id", "type", "questId", "op", "step"], path);
        return { id: blockId, type, questId: id(raw.questId, `${path}.questId`),
          op: oneOf(raw.op, `${path}.op`, ["start", "advance", "complete"] as const),
          ...(raw.step !== undefined ? { step: int(raw.step, `${path}.step`, 0) } : {}) };
      }
      case "move": {
        keys(raw, ["id", "type", "target", "route", "speed"], path);
        return { id: blockId, type, target: str(raw.target, `${path}.target`, 1, 64),
          route: arr(raw.route, `${path}.route`).map((item, index) => {
            const p = `${path}.route[${index}]`;
            const step = obj(item, p);
            keys(step, ["dir", "steps"], p);
            return { dir: oneOf(step.dir, `${p}.dir`, DIRECTIONS), steps: int(step.steps, `${p}.steps`, 1, 100) };
          }),
          ...(raw.speed !== undefined ? { speed: num(raw.speed, `${path}.speed`, Number.MIN_VALUE) } : {}) };
      }
      case "teleport": {
        keys(raw, ["id", "type", "x", "y", "direction"], path);
        return { id: blockId, type, x: int(raw.x, `${path}.x`, 0), y: int(raw.y, `${path}.y`, 0),
          ...(raw.direction !== undefined ? { direction: oneOf(raw.direction, `${path}.direction`, DIRECTIONS) } : {}) };
      }
      case "changeMap": {
        keys(raw, ["id", "type", "mapId", "spawn"], path);
        const spawnRaw = obj(raw.spawn, `${path}.spawn`);
        const spawn = "entrance" in spawnRaw
          ? { entrance: str(spawnRaw.entrance, `${path}.spawn.entrance`, 1, 120) }
          : { x: int(spawnRaw.x, `${path}.spawn.x`, 0), y: int(spawnRaw.y, `${path}.spawn.y`, 0) };
        if ("entrance" in spawnRaw) keys(spawnRaw, ["entrance"], `${path}.spawn`);
        else keys(spawnRaw, ["x", "y"], `${path}.spawn`);
        return { id: blockId, type, mapId: id(raw.mapId, `${path}.mapId`), spawn };
      }
      case "item": {
        keys(raw, ["id", "type", "op", "itemId", "quantity"], path);
        return { id: blockId, type, op: oneOf(raw.op, `${path}.op`, ["give", "take", "equip"] as const),
          itemId: id(raw.itemId, `${path}.itemId`),
          ...(raw.quantity !== undefined ? { quantity: int(raw.quantity, `${path}.quantity`, 1) } : {}) };
      }
      case "skill": {
        keys(raw, ["id", "type", "op", "skillId"], path);
        return { id: blockId, type, op: oneOf(raw.op, `${path}.op`, ["learn", "forget"] as const), skillId: id(raw.skillId, `${path}.skillId`) };
      }
      case "bgm": {
        keys(raw, ["id", "type", "mediaId", "volume", "loop"], path);
        return { id: blockId, type,
          ...(raw.mediaId !== undefined ? { mediaId: mediaId(raw.mediaId, `${path}.mediaId`) } : {}),
          ...(raw.volume !== undefined ? { volume: num(raw.volume, `${path}.volume`, 0, 1) } : {}),
          ...(raw.loop !== undefined ? { loop: bool(raw.loop, `${path}.loop`) } : {}) };
      }
      case "sfx": {
        keys(raw, ["id", "type", "mediaId", "volume"], path);
        return { id: blockId, type, mediaId: mediaId(raw.mediaId, `${path}.mediaId`),
          ...(raw.volume !== undefined ? { volume: num(raw.volume, `${path}.volume`, 0, 1) } : {}) };
      }
      case "weather": {
        keys(raw, ["id", "type", "effect", "durationMs", "transitionMs"], path);
        return { id: blockId, type, effect: oneOf(raw.effect, `${path}.effect`, WEATHER),
          ...(raw.durationMs !== undefined ? { durationMs: int(raw.durationMs, `${path}.durationMs`, 1) } : {}),
          ...(raw.transitionMs !== undefined ? { transitionMs: int(raw.transitionMs, `${path}.transitionMs`, 0) } : {}) };
      }
      case "cinematic": {
        keys(raw, ["id", "type", "mode", "to", "ms"], path);
        const mode = oneOf(raw.mode, `${path}.mode`, ["lock", "unlock", "pan"] as const);
        const to = raw.to === undefined ? undefined : point(raw.to, `${path}.to`);
        const ms = raw.ms === undefined ? undefined : int(raw.ms, `${path}.ms`, 1);
        if (mode === "pan" && (!to || ms === undefined)) fail("INVALID_FIELD", "cinematic.pan 必须同时提供 to 与 ms", path, blockId);
        return { id: blockId, type, mode, ...(to ? { to } : {}), ...(ms !== undefined ? { ms } : {}) };
      }
      case "challenge": {
        keys(raw, ["id", "type", "challengeId"], path);
        return { id: blockId, type, challengeId: id(raw.challengeId, `${path}.challengeId`) };
      }
      case "complete": {
        keys(raw, ["id", "type", "goal", "message"], path);
        return { id: blockId, type,
          ...(raw.goal !== undefined ? { goal: str(raw.goal, `${path}.goal`, 0, 120) } : {}),
          ...(raw.message !== undefined ? { message: str(raw.message, `${path}.message`, 0, 1000) } : {}) };
      }
      case "choice": return validateChoice(raw, path, blockId, { depth, limits, counter, seen });
      case "branch": return validateBranch(raw, path, blockId, { depth, limits, counter, seen });
      case "battle": return validateBattle(raw, path, blockId, { depth, limits, counter, seen });
      case "token": return validateToken(raw, path, blockId, { depth, limits, counter, seen });
      default: return fail("UNKNOWN_BLOCK", "未知事件块", `${path}.type`, blockId);
    }
  } finally {
    seen.delete(raw);
  }
}

type Ctx = { depth: number; limits: RunLimits; counter: { value: number }; seen: WeakSet<object> };

function children(raw: Record<string, unknown>, field: string, path: string, ctx: Ctx): EventBlock[] {
  return arr(raw[field], `${path}.${field}`).map((item, index) =>
    validateBlock(item, `${path}.${field}[${index}]`, ctx.depth + 1, ctx.limits, ctx.counter, ctx.seen));
}

function validateChoice(raw: Record<string, unknown>, path: string, blockId: string, ctx: Ctx): EventBlock {
  keys(raw, ["id", "type", "prompt", "options", "cancel"], path);
  const options = arr(raw.options, `${path}.options`).map((item, index) => {
    const p = `${path}.options[${index}]`;
    const option = obj(item, p);
    if (!("then" in option) && "blocks" in option) option.then = option.blocks;
    keys(option, ["id", "text", "then"], p);
    return { id: id(option.id, `${p}.id`), text: str(option.text, `${p}.text`, 1, 500), then: children(option, "then", p, ctx) };
  });
  if (options.length === 0) fail("INVALID_FIELD", "choice.options 至少需要一项", `${path}.options`);
  return { id: blockId, type: "choice", prompt: str(raw.prompt, `${path}.prompt`, 1, 1000), options,
    ...(raw.cancel !== undefined ? { cancel: children(raw, "cancel", path, ctx) } : {}) };
}

function validateBranch(raw: Record<string, unknown>, path: string, blockId: string, ctx: Ctx): EventBlock {
  keys(raw, ["id", "type", "cond", "then", "else"], path);
  return { id: blockId, type: "branch", cond: validateCondition(raw.cond, `${path}.cond`, 1, ctx.limits, ctx.seen),
    then: children(raw, "then", path, ctx), else: children(raw, "else", path, ctx) };
}

function validateBattle(raw: Record<string, unknown>, path: string, blockId: string, ctx: Ctx): EventBlock {
  keys(raw, ["id", "type", "enemyId", "onWin", "onLose"], path);
  return { id: blockId, type: "battle", enemyId: id(raw.enemyId, `${path}.enemyId`),
    onWin: children(raw, "onWin", path, ctx), onLose: children(raw, "onLose", path, ctx) };
}

function validateToken(raw: Record<string, unknown>, path: string, blockId: string, ctx: Ctx): EventBlock {
  keys(raw, ["id", "type", "challengeId", "onSuccess", "onFail"], path);
  return { id: blockId, type: "token", challengeId: id(raw.challengeId, `${path}.challengeId`),
    onSuccess: children(raw, "onSuccess", path, ctx), onFail: children(raw, "onFail", path, ctx) };
}
