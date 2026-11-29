import { Move } from "@rpgjs/server";
import type { MoveRouteStep } from "../../event-runtime/src/index.js";
import type { RpgChoiceAnswer } from "./types.js";

/** Move[s.dir](s.steps) is the public RPGJS helper; its Direction[] is a valid moveRoutes step. */
export function toMoveRoutes(route: MoveRouteStep[]): string[][] {
  return route.map((step) => {
    switch (step.dir) {
      case "up": return Move.up(step.steps);
      case "down": return Move.down(step.steps);
      case "left": return Move.left(step.steps);
      case "right": return Move.right(step.steps);
      default: return [step.dir];
    }
  });
}

/** RPGJS returns `{text,value}`; the interpreter accepts `{id}` / `{value}`. */
export function toChoiceAnswer(raw: RpgChoiceAnswer | unknown): RpgChoiceAnswer {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number") return String(raw);
  if (typeof raw !== "object") return null;
  const value = (raw as { value?: unknown; text?: string }).value;
  if (typeof value === "string" && value.length > 0) {
    return { id: value, value, text: (raw as { text?: string }).text };
  }
  return null;
}
