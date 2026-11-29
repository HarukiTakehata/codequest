import { asNumber, compare } from "./validate-condition.js";
import type { EventHost } from "./host.js";
import type { Condition } from "./types.js";

export interface ConditionReaders {
  variable: (key: string) => Promise<unknown>;
  item?: (itemId: string) => Promise<unknown>;
  quest?: (questId: string) => Promise<unknown>;
}

/**
 * Pure condition evaluator: it only reads through injected async readers, so it
 * never touches a browser or server API and stays deterministic in tests.
 * `stopped()` aborts evaluation as soon as the runner enters abort/fail state.
 */
export async function evaluateCondition(
  cond: Condition, readers: ConditionReaders, stopped: () => boolean, depth = 1,
): Promise<boolean> {
  if (stopped() || depth > 8) return false;
  switch (cond.kind) {
    case "var": {
      const value = await readers.variable(cond.key);
      return stopped() ? false : compare(cond.op, value, cond.value);
    }
    case "hasItem": {
      const raw = readers.item
        ? await readers.item(cond.itemId)
        : await readers.variable(`item:${cond.itemId}`);
      const count = asNumber(raw);
      return !stopped() && count !== null && count >= (cond.quantity ?? 1);
    }
    case "questIs": {
      const raw = readers.quest
        ? await readers.quest(cond.questId)
        : await readers.variable(`quest:${cond.questId}`);
      const step = asNumber(raw);
      return !stopped() && step !== null && step === cond.step;
    }
    case "all": {
      for (const child of cond.conditions) {
        if (!(await evaluateCondition(child, readers, stopped, depth + 1))) return false;
      }
      return !stopped();
    }
    case "any": {
      for (const child of cond.conditions) {
        if (await evaluateCondition(child, readers, stopped, depth + 1)) return true;
      }
      return false;
    }
    case "not":
      return !stopped() && !(await evaluateCondition(cond.condition, readers, stopped, depth + 1));
    default:
      return false;
  }
}

export function readersFor(
  host: EventHost, read: (work: () => Promise<unknown>) => Promise<unknown>,
): ConditionReaders {
  return {
    variable: (key) => read(() => host.getVariable(key)),
    item: host.getItemQuantity ? (itemId) => read(() => host.getItemQuantity!(itemId)) : undefined,
    quest: host.getQuestStep ? (questId) => read(() => host.getQuestStep!(questId)) : undefined,
  };
}
