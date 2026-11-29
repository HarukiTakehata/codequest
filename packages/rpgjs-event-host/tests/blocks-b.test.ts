import { describe, expect, it } from "vitest";
import { b, bridges, harness, methods, run, type Call } from "./helpers.js";

describe("后 9 类块、取消与能力缺失", () => {
  it("item give/take/equip → addItem/removeItem/equip", async () => {
    const h = harness();
    await run(h, [b("i1", "item", { op: "give", itemId: "potion", quantity: 2 }),
      b("i2", "item", { op: "take", itemId: "potion", quantity: 1 }),
      b("i3", "item", { op: "equip", itemId: "sword" })]);
    expect(h.calls.map((call) => [call.method, call.args])).toEqual([
      ["addItem", ["potion", 2]], ["removeItem", ["potion", 1]], ["equip", ["sword", true]],
    ]);
  });

  it("skill learn/forget → learnSkill/forgetSkill", async () => {
    const h = harness();
    await run(h, [b("s1", "skill", { op: "learn", skillId: "fire" }),
      b("s2", "skill", { op: "forget", skillId: "fire" })]);
    expect(methods(h)).toEqual(["learnSkill", "forgetSkill"]);
  });

  it("playBgm → stopBgm 记住同一个 mediaId", async () => {
    const h = harness();
    await run(h, [b("bg1", "bgm", { mediaId: "theme", volume: 0.5 }),
      b("bg2", "bgm", {})]);
    expect(h.calls[0]).toEqual({ method: "playSound", args: ["theme", { volume: 0.5, loop: true }] });
    expect(h.calls[1]).toEqual({ method: "stopSound", args: ["theme"] });
  });

  it("playSfx → playSound 不循环", async () => {
    const h = harness();
    await run(h, [b("sf1", "sfx", { mediaId: "ding", volume: 0.2 })]);
    expect(h.calls[0]).toEqual({ method: "playSound", args: ["ding", { volume: 0.2 }] });
  });

  it("weather rain/clear → map.setWeather / clearWeather", async () => {
    const h = harness();
    await run(h, [b("we1", "weather", { effect: "rain", durationMs: 100, transitionMs: 50 }),
      b("we2", "weather", { effect: "clear" })]);
    expect(h.calls).toEqual([
      { method: "setWeather", args: [{ effect: "rain", durationMs: 100, transitionMs: 50 }] },
      { method: "clearWeather", args: [] },
    ]);
  });

  it("cinematic lock/unlock/pan → canMove 与 cameraFollow 退化告警", async () => {
    const h = harness();
    await run(h, [b("ci1", "cinematic", { mode: "lock" }),
      b("ci2", "cinematic", { mode: "pan", to: { x: 100, y: 200 }, ms: 800 }),
      b("ci3", "cinematic", { mode: "unlock" })]);
    expect(h.player.canMove).toBe(true);
    expect(h.calls[0]).toEqual({ method: "cameraFollow", args: [h.player, { smoothMove: { time: 800 } }] });
    expect(h.host.warnings.some((w) => w.includes("自由坐标"))).toBe(true);
  });

  it("challenge → challengeBridge.open", async () => {
    const bridgeCalls: Call[] = [];
    const h = harness({ deps: bridges(bridgeCalls) });
    await run(h, [b("ch1", "challenge", { challengeId: "ch01" })]);
    expect(bridgeCalls[0]).toEqual({ method: "challenge.open", args: ["ch01"] });
  });

  it("token → showInput + tokenBridge.verifyToken 进入 onSuccess", async () => {
    const bridgeCalls: Call[] = [];
    const h = harness({ deps: bridges(bridgeCalls), inputAnswer: "abc" });
    const result = await run(h, [b("tk1", "token", {
      challengeId: "sh01", onSuccess: [b("d1", "dialog", { text: "通过" })], onFail: [],
    })]);
    expect(result.status).toBe("completed");
    expect(bridgeCalls[0]).toEqual({ method: "token.verifyToken", args: ["sh01", "abc"] });
    expect(methods(h)).toEqual(["showInput", "showText"]);
  });

  it("complete → completionBridge.complete(goal)", async () => {
    const bridgeCalls: Call[] = [];
    const h = harness({ deps: bridges(bridgeCalls) });
    await run(h, [b("cp1", "complete", { goal: "demo-complete", message: "完成" })]);
    expect(bridgeCalls[0]).toEqual({ method: "complete", args: ["demo-complete"] });
  });

  it("showChoices 返回 null → 走 cancel 块", async () => {
    const h = harness({ choiceAnswer: null });
    const result = await run(h, [b("c1", "choice", {
      prompt: "离开？", options: [{ id: "yes", text: "是", then: [b("d0", "dialog", { text: "不该跑" })] }],
      cancel: [b("d1", "dialog", { text: "取消" })],
    })]);
    expect(result.status).toBe("completed");
    expect(methods(h)).toEqual(["showChoices", "showText"]);
    expect(h.calls[1]?.args[0]).toBe("取消");
  });

  it("缺 bridge → HOST_CAPABILITY_MISSING 且不静默", async () => {
    const blocks = [
      b("ch1", "challenge", { challengeId: "ch01" }),
      b("bt1", "battle", { enemyId: "slime", onWin: [], onLose: [] }),
      b("cp1", "complete", { goal: "g" }),
    ];
    for (const block of blocks) {
      const result = await run(harness(), [block]);
      expect(result.status).toBe("failed");
      expect(result.error?.code).toBe("HOST_CAPABILITY_MISSING");
    }
  });
});
