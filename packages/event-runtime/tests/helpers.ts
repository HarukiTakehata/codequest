import { immediateClock, type EventHost, type RunContext } from "../src/index.js";
import type { EventBlock, EventJson } from "../src/index.js";

export interface Call { method: string; args: unknown[] }

export interface Harness {
  calls: Call[];
  vars: Map<string, unknown>;
  host: EventHost;
  ctx: (overrides?: Partial<RunContext>) => RunContext;
}

export function harness(): Harness {
  const calls: Call[] = [];
  const vars = new Map<string, unknown>();
  const log = (method: string, ...args: unknown[]): void => { calls.push({ method, args }); };
  const host: EventHost = {
    showText: async (text, options) => { log("showText", text, options); },
    showChoices: async (prompt, choices, options) => { log("showChoices", prompt, choices, options); return null; },
    showInput: async (prompt) => { log("showInput", prompt); return "token"; },
    getVariable: async (key) => { log("getVariable", key); return vars.get(key) ?? null; },
    setVariable: async (key, value) => { log("setVariable", key, value); vars.set(key, value); },
    giveItem: async (itemId, quantity) => { log("giveItem", itemId, quantity); },
    takeItem: async (itemId, quantity) => { log("takeItem", itemId, quantity); },
    equipItem: async (itemId) => { log("equipItem", itemId); },
    learnSkill: async (skillId) => { log("learnSkill", skillId); },
    forgetSkill: async (skillId) => { log("forgetSkill", skillId); },
    movePlayer: async (route, speed) => { log("movePlayer", route, speed); },
    moveEvent: async (target, route, speed) => { log("moveEvent", target, route, speed); },
    teleport: async (position) => { log("teleport", position); },
    changeMap: async (mapId, spawn) => { log("changeMap", mapId, spawn); },
    startBattle: async (enemyId) => { log("startBattle", enemyId); return true; },
    playBgm: async (mediaId, options) => { log("playBgm", mediaId, options); },
    stopBgm: async () => { log("stopBgm"); },
    playSfx: async (mediaId, options) => { log("playSfx", mediaId, options); },
    setWeather: async (state) => { log("setWeather", state); },
    lockInput: async () => { log("lockInput"); },
    unlockInput: async () => { log("unlockInput"); },
    panCamera: async (to, ms) => { log("panCamera", to, ms); },
    openChallenge: async (challengeId) => { log("openChallenge", challengeId); },
    verifyToken: async (challengeId, input) => { log("verifyToken", challengeId, input); return true; },
    complete: async (signal) => { log("complete", signal); },
    getItemQuantity: async (itemId) => vars.get(`item:${itemId}`) ?? 0,
    getQuestStep: async (questId) => vars.get(`quest:${questId}`) ?? 0,
  };
  return {
    calls, vars, host,
    ctx: (overrides = {}) => ({
      signal: new AbortController().signal,
      clock: immediateClock,
      ...overrides,
    }),
  };
}

export function b(id: string, type: string, fields: Record<string, unknown> = {}): EventBlock {
  return { id, type, ...fields } as EventBlock;
}

export function ev(blocks: EventBlock[], trigger: EventJson["trigger"] = { on: "action" }): EventJson {
  return { schemaVersion: 1, id: "e-test", name: "test", trigger, mode: "shared", blocks };
}

export function methods(result: { effects: Array<{ op: string }> }): string[] {
  return result.effects.map((effect) => effect.op);
}
