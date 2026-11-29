import { bool, fail, isObject, keys, oneOf } from "./guards.js";
import type { RunLimits } from "./host.js";
import type { EventBlock, EventJson, Trigger, TriggerName } from "./types.js";
import { validateBlock } from "./validate-blocks.js";

const TRIGGER_NAMES = ["action", "touch", "enterZone", "autorun"] as const;
const STRING_FIELDS_TO_SKIP = new Set([
  "id", "type", "itemId", "questId", "mapId", "challengeId", "mediaId", "key", "kind", "op", "mode", "dir",
]);

export function isTriggerName(value: unknown): value is TriggerName {
  return typeof value === "string" && (TRIGGER_NAMES as readonly string[]).includes(value);
}

/** Pre-flight validation: reject the whole event before any host call. */
export function validateEvent(input: EventJson, limits: RunLimits): EventJson {
  const root = input as unknown;
  if (!isObject(root)) fail("INVALID_FIELD", "事件必须是对象", "$");
  keys(root, ["schemaVersion", "id", "name", "trigger", "mode", "blocks"], "$");
  if (root.schemaVersion !== 1) fail("INVALID_FIELD", "schemaVersion 必须为 1", "$.schemaVersion");
  if (typeof root.id !== "string" || root.id.length === 0 || root.id.length > 64) {
    fail("INVALID_FIELD", "事件 id 必须是 1-64 字符", "$.id");
  }
  if (typeof root.name !== "string" || root.name.length === 0 || root.name.length > 120) {
    fail("INVALID_FIELD", "事件 name 必须是 1-120 字符", "$.name");
  }
  if (root.mode !== "shared" && root.mode !== "scenario") {
    fail("INVALID_FIELD", "mode 必须是 shared 或 scenario", "$.mode");
  }
  const trigger = validateTrigger(root.trigger, "$.trigger");
  if (!Array.isArray(root.blocks)) fail("INVALID_FIELD", "blocks 必须是数组", "$.blocks");

  const counter = { value: 0 };
  const seen = new WeakSet<object>();
  const blocks: EventBlock[] = root.blocks.map((raw, index) =>
    validateBlock(raw, `$.blocks[${index}]`, 1, limits, counter, seen));
  if (counter.value > limits.maxBlocks) fail("LIMIT_BLOCKS", `块数量超过 ${limits.maxBlocks}`, "$.blocks");
  checkStringBudget(blocks, "$.blocks", limits.maxStringLength);
  return {
    schemaVersion: 1,
    id: root.id,
    name: root.name,
    trigger,
    mode: root.mode,
    blocks,
  };
}

function validateTrigger(raw: unknown, path: string): Trigger {
  if (!isObject(raw)) fail("INVALID_FIELD", "trigger 必须是对象", path);
  const on = oneOf(raw.on, `${path}.on`, TRIGGER_NAMES);
  if (on === "action") {
    keys(raw, ["on"], path);
    return { on };
  }
  keys(raw, ["on", "once"], path);
  return raw.once === undefined
    ? { on }
    : { on, once: bool(raw.once, `${path}.once`) };
}

/** Structural string budget over parsed blocks; ids/enums have their own limits. */
function checkStringBudget(value: unknown, path: string, max: number): void {
  if (typeof value === "string") {
    if (!STRING_FIELDS_TO_SKIP.has(path.split(".").at(-1) ?? "") && value.length > max) {
      fail("LIMIT_STRING", `字符串长度超过 ${max}`, path);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkStringBudget(item, `${path}[${index}]`, max));
    return;
  }
  if (isObject(value)) {
    for (const [name, child] of Object.entries(value)) {
      checkStringBudget(child, `${path}.${name}`, max);
    }
  }
}
