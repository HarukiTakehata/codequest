import { immediateClock, runEvent, type EventBlock, type EventJson, type RunContext, type RunResult, type Trigger } from "../../event-runtime/src/index.js";
import { RpgjsEventHost } from "../src/index.js";
import type { RpgChoiceAnswer, RpgEventHostDeps, RpgHostMap, RpgHostPlayer } from "../src/index.js";

export interface Call { method: string; args: unknown[] }
export interface Harness {
  calls: Call[];
  player: RpgHostPlayer;
  map: RpgHostMap;
  host: RpgjsEventHost;
  ctx(overrides?: Partial<RunContext>): RunContext;
}

export function harness(options: {
  choiceAnswer?: RpgChoiceAnswer;
  inputAnswer?: string | number | null;
  deps?: RpgEventHostDeps;
} = {}): Harness {
  const calls: Call[] = [];
  const vars = new Map<string, unknown>();
  const record = (method: string, ...args: unknown[]): void => { calls.push({ method, args }); };
  const player: RpgHostPlayer = {
    canMove: true,
    speed: 3,
    showText: async (...args) => { record("showText", ...args); return null; },
    showChoices: async (...args) => {
      record("showChoices", ...args);
      return "choiceAnswer" in options ? options.choiceAnswer : { value: "yes" };
    },
    showInput: async (prompt) => { record("showInput", prompt); return options.inputAnswer ?? "token-ok"; },
    getVariable: <T>(key: string) => vars.get(key) as T | undefined,
    setVariable: (key, value) => { record("setVariable", key, value); vars.set(key, value); },
    addItem: (...args) => { record("addItem", ...args); return undefined; },
    removeItem: (...args) => { record("removeItem", ...args); return undefined; },
    equip: (...args) => record("equip", ...args),
    learnSkill: (...args) => { record("learnSkill", ...args); return undefined; },
    forgetSkill: (...args) => { record("forgetSkill", ...args); return undefined; },
    teleport: async (...args) => { record("teleport", ...args); return undefined; },
    changeDirection: (...args) => record("changeDirection", ...args),
    changeMap: async (...args) => { record("changeMap", ...args); return true; },
    playSound: (...args) => record("playSound", ...args),
    stopSound: (...args) => record("stopSound", ...args),
    cameraFollow: (...args) => record("cameraFollow", ...args),
    moveRoutes: async (...args) => { record("moveRoutes", ...args); return true; },
  };
  const map: RpgHostMap = {
    setWeather: (...args) => { record("setWeather", ...args); return null; },
    clearWeather: (...args) => record("clearWeather", ...args),
  };
  const host = new RpgjsEventHost(player, map, options.deps);
  return {
    calls, player, map, host,
    ctx: (overrides = {}) => ({
      signal: new AbortController().signal,
      clock: { sleep: async (ms) => { record("sleep", ms); } },
      ...overrides,
    }),
  };
}

export function bridges(calls: Call[]): RpgEventHostDeps {
  return {
    challengeBridge: {
      open: async (id) => { calls.push({ method: "challenge.open", args: [id] }); return true; },
      verifyToken: async (input) => { calls.push({ method: "challenge.verifyToken", args: [input] }); return { ok: true }; },
    },
    tokenBridge: {
      verifyToken: async (id, input) => { calls.push({ method: "token.verifyToken", args: [id, input] }); return { ok: true }; },
    },
    battleBridge: {
      start: async (id) => { calls.push({ method: "battle.start", args: [id] }); return { win: true }; },
    },
    completionBridge: {
      complete: async (goal) => { calls.push({ method: "complete", args: [goal] }); return true; },
    },
  };
}

export function b(id: string, type: string, fields: Record<string, unknown> = {}): EventBlock {
  return { id, type, ...fields } as EventBlock;
}

export function ev(blocks: EventBlock[], trigger: Trigger = { on: "action" }): EventJson {
  return { schemaVersion: 1, id: "ev-test", name: "测试事件", trigger, mode: "shared", blocks };
}

export async function run(h: Harness, blocks: EventBlock[], trigger?: Trigger): Promise<RunResult> {
  return runEvent(ev(blocks, trigger), h.host, h.ctx());
}

export function methods(h: Harness): string[] {
  return h.calls.map((call) => call.method);
}

export { immediateClock };
