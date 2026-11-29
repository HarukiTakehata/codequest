import { describe, expect, it } from "vitest";
import demoEvent from "../../../courses/demo/events/event-mentor.json";
import { clearRunOnceState, runEvent, triggerHookName, type EventJson } from "../src/index.js";
import { b, ev, harness, methods } from "./helpers.js";

describe("defenses, triggers and determinism", () => {
  it("abort between blocks stops all later effects", async () => {
    const h = harness();
    const controller = new AbortController();
    h.host.showText = async (text) => { h.calls.push({ method: "showText", args: [text] }); controller.abort(); };
    const result = await runEvent(ev([b("d1", "dialog", { text: "一" }), b("d2", "dialog", { text: "二" })]),
      h.host, h.ctx({ signal: controller.signal }));
    expect(result.status).toBe("aborted");
    expect(result.executed).toEqual(["d1"]);
    expect(result.effects.filter((e) => e.op === "showText")).toHaveLength(1);
  });

  it("an already aborted signal runs nothing", async () => {
    const h = harness();
    const controller = new AbortController();
    controller.abort();
    const result = await runEvent(ev([b("d1", "dialog", { text: "一" })]), h.host, h.ctx({ signal: controller.signal }));
    expect(result.status).toBe("aborted");
    expect(result.executed).toEqual([]);
    expect(result.effects).toEqual([]);
  });

  it("step, depth, block and string budgets fail structurally", async () => {
    const h = harness();
    const three = [b("d1", "dialog", { text: "a" }), b("d2", "dialog", { text: "b" }), b("d3", "dialog", { text: "c" })];
    expect((await runEvent(ev(three), h.host, h.ctx({ limits: { maxSteps: 2 } }))).error?.code).toBe("LIMIT_STEPS");
    expect((await runEvent(ev(three), h.host, h.ctx({ limits: { maxBlocks: 2 } }))).error?.code).toBe("LIMIT_BLOCKS");
    expect((await runEvent(ev([b("d1", "dialog", { text: "abcdef" })]), h.host,
      h.ctx({ limits: { maxStringLength: 5 } }))).error?.code).toBe("LIMIT_STRING");
    let nested = b("leaf", "dialog", { text: "深" });
    for (let i = 0; i < 3; i += 1) {
      nested = b(`branch${i}`, "branch", {
        cond: { kind: "var", key: "x", op: "eq", value: 1 }, then: [nested], else: [],
      });
    }
    const deep = await runEvent(ev([nested]), h.host, h.ctx({ limits: { maxDepth: 2 } }));
    expect(deep.status).toBe("failed");
    expect(deep.error?.code).toBe("LIMIT_DEPTH");
  });

  it("unknown blocks and illegal fields fail before any host call", async () => {
    const h = harness();
    const unknown = await runEvent(ev([b("x1", "notABlock", {})]), h.host, h.ctx());
    expect(unknown.status).toBe("failed");
    expect(unknown.error?.code).toBe("UNKNOWN_BLOCK");
    expect(unknown.effects).toEqual([]);
    const extra = await runEvent(ev([b("d1", "dialog", { text: "ok", surprise: 1 })]), h.host, h.ctx());
    expect(extra.error?.code).toBe("INVALID_FIELD");
    const badEnum = await runEvent(ev([b("w1", "weather", { effect: "sunny" })]), h.host, h.ctx());
    expect(badEnum.error?.code).toBe("INVALID_FIELD");
  });

  it("host rejection is converted to a structured failure", async () => {
    const h = harness();
    h.host.showText = async () => { throw new Error("GUI 断开"); };
    const result = await runEvent(ev([b("d1", "dialog", { text: "一" })]), h.host, h.ctx());
    expect(result.status).toBe("failed");
    expect(result.error).toMatchObject({ code: "HOST_ERROR", message: "GUI 断开", blockId: "d1" });
    expect(result.effects).toEqual([]);
  });

  it("autorun.once and touch.once dedupe within one RunContext", async () => {
    const h = harness();
    const ctx = h.ctx();
    const auto = ev([b("d1", "dialog", { text: "自动" })], { on: "autorun", once: true });
    expect((await runEvent(auto, h.host, ctx)).status).toBe("completed");
    const second = await runEvent(auto, h.host, ctx);
    expect(second.status).toBe("completed");
    expect(second.skipped).toBe("already-ran");
    expect(second.effects).toEqual([]);
    expect((await runEvent(auto, h.host, h.ctx())).executed).toEqual(["d1"]);
    const touch = ev([b("d1", "dialog", { text: "触碰" })], { on: "touch", once: true });
    expect((await runEvent(touch, h.host, ctx)).executed).toEqual(["d1"]);
    expect((await runEvent(touch, h.host, ctx)).skipped).toBe("already-ran");
    clearRunOnceState(ctx);
    expect((await runEvent(touch, h.host, ctx)).executed).toEqual(["d1"]);
  });

  it("repeated runs with fresh contexts produce identical effects", async () => {
    const make = () => ({ event: ev([
      b("d1", "dialog", { text: "固定" }),
      b("b1", "branch", { cond: { kind: "var", key: "k", op: "gte", value: 2 },
        then: [b("v1", "variable", { key: "k", op: "add", value: 1 })], else: [] }),
    ]), h: harness() });
    const first = make();
    const a = await runEvent(first.event, first.h.host, first.h.ctx());
    const second = make();
    const bResult = await runEvent(second.event, second.h.host, second.h.ctx());
    expect(a.effects).toEqual(bResult.effects);
    expect(a.executed).toEqual(bResult.executed);
  });

  it("runs the real demo event end to end and maps triggers", async () => {
    const h = harness();
    const result = await runEvent(demoEvent as unknown as EventJson, h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(result.executed).toHaveLength(21);
    expect(methods(result).at(-1)).toBe("complete");
    expect(triggerHookName({ on: "action" })).toBe("onAction");
    expect(triggerHookName({ on: "autorun" })).toBe("onInit");
    expect(triggerHookName({ on: "enterZone" })).toBe("onPlayerTouch");
  });
});
