import { describe, expect, it } from "vitest";
import { runEvent } from "../src/index.js";
import { b, ev, harness, methods } from "./helpers.js";

describe("teacher event blocks: item through complete", () => {
  it("item give/take/equip dispatch to distinct host methods", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("i1", "item", { op: "give", itemId: "potion", quantity: 2 }),
      b("i2", "item", { op: "take", itemId: "potion", quantity: 1 }),
      b("i3", "item", { op: "equip", itemId: "sword" }),
    ]), h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(methods(result)).toEqual(["giveItem", "takeItem", "equipItem"]);
    expect(h.calls[0]).toEqual({ method: "giveItem", args: ["potion", 2] });
    h.host.equipItem = undefined;
    const missing = await runEvent(ev([b("i3", "item", { op: "equip", itemId: "sword" })]), h.host, h.ctx());
    expect(missing.error?.code).toBe("HOST_CAPABILITY_MISSING");
  });

  it("skill learn/forget dispatch to their host methods", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("s1", "skill", { op: "learn", skillId: "fire" }),
      b("s2", "skill", { op: "forget", skillId: "ice" }),
    ]), h.host, h.ctx());
    expect(methods(result)).toEqual(["learnSkill", "forgetSkill"]);
    expect(result.status).toBe("completed");
  });

  it("bgm with mediaId plays, without mediaId stops", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("bg1", "bgm", { mediaId: "theme", volume: 0.5, loop: true }),
      b("bg2", "bgm", {}),
    ]), h.host, h.ctx());
    expect(methods(result)).toEqual(["playBgm", "stopBgm"]);
    expect(h.calls[0]).toEqual({ method: "playBgm", args: ["theme", { volume: 0.5, loop: true }] });
  });

  it("sfx and weather call playSfx and setWeather", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("sf1", "sfx", { mediaId: "coin", volume: 0.2 }),
      b("we1", "weather", { effect: "rain", durationMs: 3000, transitionMs: 500 }),
      b("we2", "weather", { effect: "clear" }),
    ]), h.host, h.ctx());
    expect(methods(result)).toEqual(["playSfx", "setWeather", "setWeather"]);
    expect(h.calls[1]).toEqual({ method: "setWeather", args: [{ effect: "rain", durationMs: 3000, transitionMs: 500 }] });
    expect(h.calls[2]).toEqual({ method: "setWeather", args: [{ effect: "clear", durationMs: undefined, transitionMs: undefined }] });
  });

  it("cinematic lock/unlock/pan use the matching host methods", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("ci1", "cinematic", { mode: "lock" }),
      b("ci2", "cinematic", { mode: "pan", to: { x: 10, y: 20 }, ms: 800 }),
      b("ci3", "cinematic", { mode: "unlock" }),
    ]), h.host, h.ctx());
    expect(methods(result)).toEqual(["lockInput", "panCamera", "unlockInput"]);
    const invalid = await runEvent(ev([b("ci4", "cinematic", { mode: "pan" })]), h.host, h.ctx());
    expect(invalid.status).toBe("failed");
    expect(invalid.error?.code).toBe("INVALID_FIELD");
  });

  it("challenge opens the challenge GUI", async () => {
    const h = harness();
    const result = await runEvent(ev([b("ch1", "challenge", { challengeId: "ch01_js_hello" })]), h.host, h.ctx());
    expect(methods(result)).toEqual(["openChallenge"]);
    expect(h.calls[0]).toEqual({ method: "openChallenge", args: ["ch01_js_hello"] });
  });

  it("token success and failure run the matching nested branch", async () => {
    const h = harness();
    const token = () => b("tk1", "token", {
      challengeId: "sh01",
      onSuccess: [b("ok1", "dialog", { text: "通过" })],
      onFail: [b("no1", "dialog", { text: "未通过" })],
    });
    const ok = await runEvent(ev([token()]), h.host, h.ctx());
    expect(ok.executed).toEqual(["tk1", "ok1"]);
    expect(methods(ok)).toEqual(["showInput", "verifyToken", "token-outcome", "showText"]);
    h.host.verifyToken = async () => false;
    const fail = await runEvent(ev([token()]), h.host, h.ctx());
    expect(fail.executed).toEqual(["tk1", "no1"]);
    h.host.showInput = async () => null;
    const cancelled = await runEvent(ev([token()]), h.host, h.ctx());
    expect(cancelled.executed).toEqual(["tk1", "no1"]);
    expect(cancelled.effects[1]).toMatchObject({ op: "verifyToken", result: { ok: false, reason: "no-input" } });
  });

  it("complete sends one idempotent completion signal", async () => {
    const h = harness();
    const result = await runEvent(ev([b("cp1", "complete", { goal: "demo-complete", message: "完成" })]), h.host, h.ctx());
    expect(methods(result)).toEqual(["complete"]);
    expect(h.calls[0]).toEqual({ method: "complete", args: [{ goal: "demo-complete", message: "完成" }] });
  });
});
