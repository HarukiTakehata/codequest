import type { EventDefinition } from "@rpgjs/server";
import {
  immediateClock, runEvent, triggerHookName,
  type EventJson, type RunContext, type RunResult,
} from "../../event-runtime/src/index.js";
import { RpgjsEventHost } from "./host.js";
import type { RpgEventHostDeps, RpgHostMap, RpgHostPlayer, ZoneHitbox } from "./types.js";

type HookName = "onAction" | "onPlayerTouch" | "onInit";

/** once dedupe is scoped by room object -> player object -> event id. */
const onceByRoom = new WeakMap<object, WeakMap<object, Set<string>>>();

export function clearRegisterOnceState(room?: object): void {
  if (room) onceByRoom.delete(room);
}

export interface RegisterEventOptions extends RpgEventHostDeps {
  room?: object;
  map?: RpgHostMap;
  signal?: AbortSignal;
  clock?: RunContext["clock"];
  limits?: RunContext["limits"];
  zone?: ZoneHitbox;
  onResult?: (result: RunResult, event: EventJson) => void;
}

/** Build a public RPGJS EventDefinition; the DO room decides placement/dynamic spawn. */
export function registerEvent(
  eventJson: EventJson, player: RpgHostPlayer, options: RegisterEventOptions = {},
): EventDefinition {
  const hookName = triggerHookName(eventJson.trigger) as HookName;
  const room = options.room ?? options.map ?? player;
  const { room: _room, map, signal, clock, limits, zone, onResult, ...deps } = options;
  void _room;
  const warnings: string[] = [];
  const warn = (message: string): void => { warnings.push(message); options.onWarning?.(message); };
  const missingMap: RpgHostMap = {
    setWeather: () => { warn("map 缺失：setWeather 未执行"); return null; },
    clearWeather: () => warn("map 缺失：clearWeather 未执行"),
  };
  const host = new RpgjsEventHost(player, map ?? missingMap, { ...deps, onWarning: warn });

  const definition: EventDefinition = { name: eventJson.name, mode: eventJson.mode };
  if (eventJson.trigger.on === "enterZone") {
    if (!zone) warn("enterZone 需要 zone hitbox 参数；当前仅绑定 onPlayerTouch，DO 房间适配待办");
    (definition as Record<string, unknown>).__codequestZone = zone;
  }
  (definition as Record<string, unknown>).__codequestWarnings = warnings;

  const run = async (hookPlayer?: unknown): Promise<void> => {
    const actor = hookPlayer && typeof hookPlayer === "object" ? hookPlayer as RpgHostPlayer : player;
    if (eventJson.trigger.on !== "action" && eventJson.trigger.once === true) {
      const byPlayer = onceByRoom.get(room) ?? new WeakMap<object, Set<string>>();
      const seen = byPlayer.get(actor) ?? new Set<string>();
      if (seen.has(eventJson.id)) { warn(`${eventJson.id} 已执行，跳过`); return; }
      seen.add(eventJson.id);
      byPlayer.set(actor, seen);
      onceByRoom.set(room, byPlayer);
    }
    const ctx: RunContext = {
      signal: signal ?? new AbortController().signal,
      clock: clock ?? immediateClock,
      limits,
    };
    const runHost = actor === player
      ? host : new RpgjsEventHost(actor, map ?? missingMap, { ...deps, onWarning: warn });
    const result = await runEvent(eventJson, runHost, ctx);
    if (result.status === "failed") warn(`事件 ${eventJson.id} 失败: ${result.error?.code ?? "UNKNOWN"}`);
    onResult?.(result, eventJson);
  };

  (definition as Record<string, unknown>)[hookName] = hookName === "onInit"
    ? async (): Promise<void> => { await run(); }
    : async (hookPlayer?: unknown): Promise<void> => { await run(hookPlayer); };
  return definition;
}
