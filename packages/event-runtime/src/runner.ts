import { InvalidEventError, isObject } from "./guards.js";
import {
  DEFAULT_LIMITS, immediateClock,
  type ChoiceAnswer, type EffectRecord, type EventHost, type RunContext,
  type RunLimits, type RunResult,
} from "./host.js";
import { evaluateCondition, readersFor } from "./condition.js";
import { asNumber } from "./validate-condition.js";
import type { Condition, EventBlock, EventJson } from "./types.js";
import { validateEvent } from "./validate.js";

type Control = "none" | "blocked" | "aborted" | "failed";

interface RunnerState {
  host: EventHost;
  clock: RunContext["clock"];
  limits: RunLimits;
  signal: AbortSignal;
  abortPromise: Promise<{ aborted: true }>;
  result: RunResult;
  control: Control;
  steps: number;
  waitedMs: number;
}

interface LogTarget { block: EventBlock; path: string; op: string; args: Record<string, unknown> }

/** `once` bookkeeping is keyed by the RunContext object, not by module-global state. */
const onceRuns = new WeakMap<object, Set<string>>();

export function clearRunOnceState(ctx: RunContext): void {
  onceRuns.delete(ctx);
}

export async function runEvent(event: EventJson, host: EventHost, ctx: RunContext): Promise<RunResult> {
  const limits: RunLimits = { ...DEFAULT_LIMITS, ...(ctx.limits ?? {}) };
  const signal = ctx.signal ?? new AbortController().signal;
  const clock = ctx.clock ?? immediateClock;
  const result: RunResult = { status: "completed", executed: [], effects: [] };
  let removeListener = (): void => {};
  const abortPromise = new Promise<{ aborted: true }>((resolve) => {
    if (signal.aborted) { resolve({ aborted: true }); return; }
    const handler = (): void => resolve({ aborted: true });
    signal.addEventListener("abort", handler, { once: true });
    removeListener = (): void => signal.removeEventListener("abort", handler);
  });
  const state: RunnerState = {
    host, clock, limits, signal, abortPromise, result, control: "none", steps: 0, waitedMs: 0,
  };
  try {
    const parsed = validateEvent(event, limits);
    const trigger = parsed.trigger;
    if (trigger.on !== "action" && trigger.once === true) {
      const dedupeKey = `${trigger.on}:${parsed.id}`;
      const seen = onceRuns.get(ctx) ?? new Set<string>();
      if (seen.has(dedupeKey)) { result.skipped = "already-ran"; return result; }
      seen.add(dedupeKey);
      onceRuns.set(ctx, seen);
    }
    await runBlocks(parsed.blocks, state, "$.blocks", 1);
  } catch (error) {
    setFailure(state, error);
  } finally {
    removeListener();
    result.waitedMs = state.waitedMs;
    result.status = state.control === "aborted" || signal.aborted
      ? "aborted" : state.control === "failed" || result.error ? "failed" : "completed";
  }
  return result;
}

function checkAbort(state: RunnerState): boolean {
  if (state.signal.aborted || state.control === "aborted") { state.control = "aborted"; return true; }
  return false;
}

function failRun(state: RunnerState, code: string, message: string, block?: EventBlock, path?: string): void {
  if (state.control === "failed") return;
  state.control = "failed";
  state.result.error = { code, message, ...(block ? { blockId: block.id } : {}), ...(path ? { path } : {}) };
}

function setFailure(state: RunnerState, error: unknown, block?: EventBlock, path?: string): void {
  if (state.control === "failed") return;
  if (error instanceof InvalidEventError) {
    failRun(state, error.code, error.message, block, path);
    state.result.error = { code: error.code, message: error.message,
      ...(error.blockId ? { blockId: error.blockId } : {}), ...(error.path ? { path: error.path } : {}) };
    return;
  }
  failRun(state, "HOST_ERROR", error instanceof Error ? error.message : String(error), block, path);
}

function pushEffect(state: RunnerState, target: LogTarget, result?: unknown): void {
  const record: EffectRecord = {
    blockId: target.block.id, type: target.block.type,
    op: target.op, path: target.path, args: target.args,
  };
  if (result !== undefined) record.result = result;
  state.result.effects.push(record);
}

/** Cancellable host call. No effect is logged when abort wins or the host throws. */
async function call<T>(state: RunnerState, work: () => Promise<T>, target?: LogTarget): Promise<T | undefined> {
  if (checkAbort(state) || state.control !== "none") return undefined;
  let settled: Promise<{ kind: "value"; value: T } | { kind: "error"; error: unknown }>;
  try {
    settled = work().then(
      (value) => ({ kind: "value" as const, value }),
      (error: unknown) => ({ kind: "error" as const, error }),
    );
  } catch (error) {
    setFailure(state, error);
    return undefined;
  }
  const outcome = await Promise.race([settled, state.abortPromise.then(() => ({ kind: "abort" as const }))]);
  if (outcome.kind === "abort") { state.control = "aborted"; return undefined; }
  if (outcome.kind === "error") {
    setFailure(state, outcome.error, target?.block, target?.path);
    return undefined;
  }
  return outcome.value;
}

async function invoke<T>(state: RunnerState, target: LogTarget, work: () => Promise<T>): Promise<T | undefined> {
  const value = await call(state, work, target);
  if (state.control === "none") pushEffect(state, target, value);
  return value;
}

function log(block: EventBlock, path: string, op: string, args: Record<string, unknown>): LogTarget {
  return { block, path, op, args };
}

function stopped(state: RunnerState): boolean {
  return checkAbort(state) || state.control !== "none";
}

async function readVariable(state: RunnerState, key: string): Promise<unknown> {
  return call(state, () => state.host.getVariable(key));
}

async function evalCond(state: RunnerState, cond: Condition): Promise<boolean> {
  const readers = readersFor(state.host, (work) => call(state, work) as Promise<unknown>);
  return evaluateCondition(cond, readers, () => stopped(state));
}

async function runBlocks(blocks: EventBlock[], state: RunnerState, prefix: string, depth: number): Promise<void> {
  if (depth > state.limits.maxDepth) {
    failRun(state, "LIMIT_DEPTH", `块嵌套超过 ${state.limits.maxDepth} 层`);
    return;
  }
  for (let index = 0; index < blocks.length; index += 1) {
    if (stopped(state)) return;
    const block = blocks[index]!;
    const path = `${prefix}[${index}]`;
    state.steps += 1;
    if (state.steps > state.limits.maxSteps) {
      failRun(state, "LIMIT_STEPS", `执行步数超过 ${state.limits.maxSteps}`, block, path);
      return;
    }
    state.result.executed.push(block.id);
    await runBlock(block, state, path, depth);
  }
}

async function runBlock(block: EventBlock, state: RunnerState, path: string, depth: number): Promise<void> {
  const host = state.host;
  switch (block.type) {
    case "dialog":
      await invoke(state, log(block, path, "showText", { text: block.text, speaker: block.speaker,
        position: block.position, typewriter: block.typewriter }), () => host.showText(block.text, {
        ...(block.speaker !== undefined ? { speaker: block.speaker } : {}),
        ...(block.position !== undefined ? { position: block.position } : {}),
        ...(block.typewriter !== undefined ? { typewriter: block.typewriter } : {}),
      }));
      return;
    case "choice": {
      const choices = block.options.map((option) => ({ id: option.id, text: option.text }));
      const answer = await invoke(state, log(block, path, "showChoices", {
        prompt: block.prompt, options: choices, cancellable: Boolean(block.cancel),
      }), () => host.showChoices(block.prompt, choices, { cancellable: Boolean(block.cancel) }));
      if (state.control !== "none") return;
      const selected = normalizeChoice(answer as ChoiceAnswer | undefined);
      if (selected === undefined) { failRun(state, "CHOICE_INVALID", "选项返回值无法识别", block, path); return; }
      if (selected === null) {
        if (block.cancel) await runBlocks(block.cancel, state, `${path}.cancel`, depth + 1);
        return;
      }
      const index = block.options.findIndex((option) => option.id === selected);
      if (index < 0) { failRun(state, "CHOICE_INVALID", `未知选项 ${selected}`, block, path); return; }
      await runBlocks(block.options[index]!.then, state, `${path}.options[${index}].then`, depth + 1);
      return;
    }
    case "branch": {
      const taken = await evalCond(state, block.cond);
      if (state.control !== "none") return;
      pushEffect(state, log(block, path, "branch", { cond: block.cond }), { branch: taken ? "then" : "else" });
      await runBlocks(taken ? block.then : block.else, state, `${path}.${taken ? "then" : "else"}`, depth + 1);
      return;
    }
    case "gate": {
      const allowed = await evalCond(state, block.cond);
      if (state.control !== "none") return;
      pushEffect(state, log(block, path, "gate", { cond: block.cond }), { allowed });
      if (!allowed) {
        if (block.denyDialog !== undefined) {
          await invoke(state, log(block, path, "showText", { text: block.denyDialog }),
            () => host.showText(block.denyDialog!));
        }
        if (state.control !== "none") return;
        state.result.blockedBy = block.id;
        state.control = "blocked";
      }
      return;
    }
    case "wait": {
      if (block.ms > state.limits.maxWaitMs || state.waitedMs + block.ms > state.limits.maxWaitMs) {
        failRun(state, "LIMIT_WAIT", `等待预算超过 ${state.limits.maxWaitMs}ms`, block, path);
        return;
      }
      state.waitedMs += block.ms;
      await invoke(state, log(block, path, "sleep", { ms: block.ms }), () => state.clock.sleep(block.ms));
      return;
    }
    case "variable": {
      if (block.op === "set") {
        await invoke(state, log(block, path, "setVariable", { key: block.key, op: "set", value: block.value }),
          () => host.setVariable(block.key, block.value));
        return;
      }
      const previous = asNumber(await readVariable(state, block.key));
      if (state.control !== "none") return;
      const delta = asNumber(block.value) ?? 0;
      const next = block.op === "add" ? (previous ?? 0) + delta : (previous ?? 0) - delta;
      if (!Number.isFinite(next)) { failRun(state, "INVALID_VARIABLE", "变量运算结果不是有限数字", block, path); return; }
      await invoke(state, log(block, path, "setVariable", { key: block.key, op: block.op, value: block.value, previous, next }),
        () => host.setVariable(block.key, next));
      return;
    }
    case "quest": {
      const stepKey = `quest:${block.questId}`;
      const completedKey = `${stepKey}:completed`;
      if (block.op !== "complete") {
        let next = block.step;
        if (next === undefined && block.op === "start") next = 0;
        if (next === undefined) {
          const raw = host.getQuestStep
            ? await call(state, () => host.getQuestStep!(block.questId))
            : await readVariable(state, stepKey);
          if (state.control !== "none") return;
          next = (asNumber(raw) ?? 0) + 1;
        }
        await invoke(state, log(block, path, "setVariable", { key: stepKey, value: next }),
          () => host.setVariable(stepKey, next));
      } else {
        await invoke(state, log(block, path, "setVariable", { key: completedKey, value: true }),
          () => host.setVariable(completedKey, true));
        if (state.control !== "none") return;
        if (block.step !== undefined) {
          await invoke(state, log(block, path, "setVariable", { key: stepKey, value: block.step }),
            () => host.setVariable(stepKey, block.step!));
        }
      }
      if (state.control !== "none") return;
      pushEffect(state, log(block, path, "quest", { questId: block.questId, op: block.op, step: block.step }),
        { stepKey, completedKey });
      return;
    }
    default:
      await runRemainingBlocks(block, state, path, depth);
  }
}

async function runRemainingBlocks(block: EventBlock, state: RunnerState, path: string, depth: number): Promise<void> {
  const host = state.host;
  switch (block.type) {
    case "move": {
      const target = block.target;
      const op = target === "player" ? "movePlayer" : "moveEvent";
      await invoke(state, log(block, path, op, { target, route: block.route, speed: block.speed }),
        () => target === "player" ? host.movePlayer(block.route, block.speed) : host.moveEvent(target, block.route, block.speed));
      return;
    }
    case "teleport":
      await invoke(state, log(block, path, "teleport", { x: block.x, y: block.y, direction: block.direction }),
        () => host.teleport({ x: block.x, y: block.y, direction: block.direction }));
      return;
    case "changeMap":
      await invoke(state, log(block, path, "changeMap", { mapId: block.mapId, spawn: block.spawn }),
        () => host.changeMap(block.mapId, block.spawn));
      return;
    case "battle": {
      const result = await invoke(state, log(block, path, "startBattle", { enemyId: block.enemyId }),
        () => host.startBattle(block.enemyId));
      if (state.control !== "none") return;
      const outcome = battleOutcome(result);
      if (outcome === undefined) { failRun(state, "BATTLE_RESULT_INVALID", "战斗结果无法识别", block, path); return; }
      pushEffect(state, log(block, path, "battle-outcome", { enemyId: block.enemyId }), { outcome });
      const branch = outcome === "win" ? block.onWin : block.onLose;
      await runBlocks(branch, state, `${path}.${outcome === "win" ? "onWin" : "onLose"}`, depth + 1);
      return;
    }
    case "item": {
      const quantity = block.quantity ?? 1;
      if (block.op === "equip") {
        if (!host.equipItem) { failRun(state, "HOST_CAPABILITY_MISSING", "host.equipItem 未实现", block, path); return; }
        await invoke(state, log(block, path, "equipItem", { itemId: block.itemId, op: "equip" }),
          () => host.equipItem!(block.itemId));
        return;
      }
      const op = block.op === "give" ? "giveItem" : "takeItem";
      await invoke(state, log(block, path, op, { itemId: block.itemId, quantity, op: block.op }),
        () => block.op === "give" ? host.giveItem(block.itemId, quantity) : host.takeItem(block.itemId, quantity));
      return;
    }
    case "skill": {
      if (block.op === "forget") {
        if (!host.forgetSkill) { failRun(state, "HOST_CAPABILITY_MISSING", "host.forgetSkill 未实现", block, path); return; }
        await invoke(state, log(block, path, "forgetSkill", { skillId: block.skillId }),
          () => host.forgetSkill!(block.skillId));
        return;
      }
      await invoke(state, log(block, path, "learnSkill", { skillId: block.skillId }),
        () => host.learnSkill(block.skillId));
      return;
    }
    default:
      await runFinalBlocks(block, state, path, depth);
  }
}

async function runFinalBlocks(block: EventBlock, state: RunnerState, path: string, depth: number): Promise<void> {
  const host = state.host;
  switch (block.type) {
    case "bgm":
      if (block.mediaId === undefined) {
        await invoke(state, log(block, path, "stopBgm", {}), () => host.stopBgm());
      } else {
        await invoke(state, log(block, path, "playBgm", { mediaId: block.mediaId, volume: block.volume, loop: block.loop }),
          () => host.playBgm(block.mediaId!, { volume: block.volume, loop: block.loop }));
      }
      return;
    case "sfx":
      await invoke(state, log(block, path, "playSfx", { mediaId: block.mediaId, volume: block.volume }),
        () => host.playSfx(block.mediaId, { volume: block.volume }));
      return;
    case "weather":
      await invoke(state, log(block, path, "setWeather", {
        effect: block.effect, durationMs: block.durationMs, transitionMs: block.transitionMs,
      }), () => host.setWeather({ effect: block.effect, durationMs: block.durationMs, transitionMs: block.transitionMs }));
      return;
    case "cinematic": {
      if (block.mode === "lock") { await invoke(state, log(block, path, "lockInput", {}), () => host.lockInput()); return; }
      if (block.mode === "unlock") { await invoke(state, log(block, path, "unlockInput", {}), () => host.unlockInput()); return; }
      await invoke(state, log(block, path, "panCamera", { to: block.to, ms: block.ms }),
        () => host.panCamera(block.to!, block.ms!));
      return;
    }
    case "challenge":
      await invoke(state, log(block, path, "openChallenge", { challengeId: block.challengeId }),
        () => host.openChallenge(block.challengeId));
      return;
    case "token": {
      const prompt = "请输入令牌";
      const input = await invoke(state, log(block, path, "showInput", { prompt }), () => host.showInput(prompt));
      if (state.control !== "none") return;
      let passed = false;
      if (input !== null && input !== undefined && String(input).length > 0) {
        if (String(input).length > state.limits.maxStringLength) {
          failRun(state, "LIMIT_STRING", "令牌输入超过字符串上限", block, path);
          return;
        }
        const verified = await invoke(state, log(block, path, "verifyToken", { challengeId: block.challengeId, input }),
          () => host.verifyToken(block.challengeId, input));
        if (state.control !== "none") return;
        passed = tokenPassed(verified);
      } else {
        pushEffect(state, log(block, path, "verifyToken", { challengeId: block.challengeId, input }),
          { ok: false, reason: "no-input" });
      }
      pushEffect(state, log(block, path, "token-outcome", { challengeId: block.challengeId }), { passed });
      const branch = passed ? block.onSuccess : block.onFail;
      await runBlocks(branch, state, `${path}.${passed ? "onSuccess" : "onFail"}`, depth + 1);
      return;
    }
    case "complete":
      await invoke(state, log(block, path, "complete", { goal: block.goal, message: block.message }),
        () => host.complete({ goal: block.goal, message: block.message }));
      return;
    default:
      failRun(state, "UNKNOWN_BLOCK", "未知事件块", block, path);
  }
}

function normalizeChoice(answer: ChoiceAnswer | undefined): string | null | undefined {
  if (answer === null || answer === undefined) return null;
  if (typeof answer === "string") return answer;
  const value = answer.id ?? answer.value ?? answer.text;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function battleOutcome(value: unknown): "win" | "lose" | undefined {
  if (value === undefined || value === null) return "win";
  if (typeof value === "boolean") return value ? "win" : "lose";
  if (typeof value === "string") {
    const text = value.toLowerCase();
    if (text === "win" || text === "victory") return "win";
    if (text === "lose" || text === "loss" || text === "defeat") return "lose";
    return undefined;
  }
  if (isObject(value)) {
    const candidate = value.outcome ?? value.result ?? value.win;
    if (typeof candidate === "boolean") return candidate ? "win" : "lose";
    if (typeof candidate === "string") return battleOutcome(candidate);
  }
  return undefined;
}

function tokenPassed(value: unknown): boolean {
  if (value === true || value === "ok" || value === "success") return true;
  return isObject(value) && (value.ok === true || value.success === true || value.valid === true);
}
