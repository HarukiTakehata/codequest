import type { EventDefinition } from "@rpgjs/server";
import { describe, expect, it } from "vitest";
import { triggerHookName, type Trigger } from "../../event-runtime/src/index.js";
import { clearRegisterOnceState, registerEvent } from "../src/index.js";
import { b, ev, harness } from "./helpers.js";

function hook(def: EventDefinition, name: string): (player?: unknown) => Promise<void> {
  const value = (def as unknown as Record<string, unknown>)[name];
  return value as (player?: unknown) => Promise<void>;
}

const cases: Array<[Trigger, string]> = [
  [{ on: "action" }, "onAction"],
  [{ on: "touch" }, "onPlayerTouch"],
  [{ on: "enterZone", once: true }, "onPlayerTouch"],
  [{ on: "autorun", once: true }, "onInit"],
];

describe("registerEvent 生成公开 EventDefinition", () => {
  it("triggerHookName 覆盖 4 种触发", () => {
    expect(cases.map(([trigger]) => triggerHookName(trigger))).toEqual([
      "onAction", "onPlayerTouch", "onPlayerTouch", "onInit",
    ]);
  });

  it("只在对应 hook 上注册函数", () => {
    for (const [trigger, expected] of cases) {
      const h = harness();
      const def = registerEvent(ev([b("d1", "dialog", { text: "hi" })], trigger), h.player, { map: h.map });
      expect(typeof hook(def, expected)).toBe("function");
      for (const other of ["onAction", "onPlayerTouch", "onInit"].filter((name) => name !== expected)) {
        expect((def as unknown as Record<string, unknown>)[other]).toBeUndefined();
      }
    }
  });

  it("hook 收到玩家时以该玩家构造 host", async () => {
    const owner = harness();
    const actor = harness();
    const def = registerEvent(ev([b("d1", "dialog", { text: "hi" })]), owner.player, { map: owner.map });
    await hook(def, "onAction")(actor.player);
    expect(owner.calls).toHaveLength(0);
    expect(actor.calls[0]).toEqual({ method: "showText", args: ["hi", {}] });
  });

  it("autorun.once 按 room/player 去重，跨玩家与跨房间仍执行", async () => {
    const room = {};
    clearRegisterOnceState(room);
    const event = ev([b("d1", "dialog", { text: "once" })], { on: "autorun", once: true });
    const first = harness();
    const def1 = registerEvent(event, first.player, { room, map: first.map });
    const def2 = registerEvent(event, first.player, { room, map: first.map });
    await hook(def1, "onInit")();
    await hook(def2, "onInit")();
    expect(first.calls).toHaveLength(1);

    const otherPlayer = harness();
    await hook(registerEvent(event, otherPlayer.player, { room, map: otherPlayer.map }), "onInit")();
    expect(otherPlayer.calls).toHaveLength(1);

    const otherRoom = harness();
    await hook(registerEvent(event, otherRoom.player, { room: {}, map: otherRoom.map }), "onInit")();
    expect(otherRoom.calls).toHaveLength(1);
  });

  it("enterZone 保留 hitbox 参数，缺参时告警", () => {
    const h = harness();
    const event = ev([b("d1", "dialog", { text: "zone" })], { on: "enterZone", once: true });
    const missing = registerEvent(event, h.player, { map: h.map });
    const warnings = (missing as unknown as Record<string, unknown>).__codequestWarnings as string[];
    expect(warnings.some((message) => message.includes("hitbox"))).toBe(true);
    const zone = { x: 0, y: 0, width: 32, height: 32 };
    const withZone = registerEvent(event, h.player, { map: h.map, zone });
    expect((withZone as unknown as Record<string, unknown>).__codequestZone).toEqual(zone);
  });
});
