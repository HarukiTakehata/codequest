import type { Trigger } from "./types.js";

/** Adapter hint: RPGJS event hook name for each teacher trigger. */
export function triggerHookName(trigger: Trigger): string {
  switch (trigger.on) {
    case "action": return "onAction";
    case "touch": return "onPlayerTouch";
    case "enterZone": return "onPlayerTouch";
    case "autorun": return "onInit";
  }
}

/** `action` has no `once` in the schema; the other three do. */
export function isOnceTrigger(trigger: Trigger): boolean {
  return trigger.on !== "action" && trigger.once === true;
}
