import { describe, expect, it } from "vitest";
import { b, bridges, harness, methods, run, type Call } from "./helpers.js";

describe("前 11 类块委托到正确的 RPGJS 方法", () => {
  it("dialog → showText 映射 typewriter/speaker/position", async () => {
    const h = harness();
    const result = await run(h, [b("d1", "dialog", {
      text: "欢迎", speaker: "导师", position: "top", typewriter: false,
    })]);
    expect(result.status).toBe("completed");
    expect(h.calls[0]).toEqual({ method: "showText", args: ["欢迎", {
      position: "top", typewriterEffect: false, speaker: "导师",
    }] });
  });

  it("choice → showChoices({value:id}) 并进入 then", async () => {
    const h = harness({ choiceAnswer: { value: "yes", text: "是" } });
    const result = await run(h, [b("c1", "choice", {
      prompt: "继续？", options: [{ id: "yes", text: "是", then: [b("d1", "dialog", { text: "好" })] }],
    })]);
    expect(result.status).toBe("completed");
    expect(h.calls[0]?.args[1]).toEqual([{ text: "是", value: "yes" }]);
    expect(methods(h)).toEqual(["showChoices", "showText"]);
  });

  it("branch → getVariable 后只跑命中支", async () => {
    const h = harness();
    h.player.setVariable("flag", true);
    h.calls.length = 0;
    await run(h, [b("br1", "branch", {
      cond: { kind: "var", key: "flag", op: "eq", value: true },
      then: [b("d1", "dialog", { text: "then" })], else: [b("d2", "dialog", { text: "else" })],
    })]);
    expect(methods(h)).toEqual(["showText"]);
    expect(h.calls[0]?.args[0]).toBe("then");
  });

  it("gate → 条件不满足时 showText(denyDialog) 并 blockedBy", async () => {
    const h = harness();
    const result = await run(h, [b("g1", "gate", {
      cond: { kind: "var", key: "missing", op: "eq", value: true }, denyDialog: "未解锁",
    }), b("d1", "dialog", { text: "不应执行" })]);
    expect(result.blockedBy).toBe("g1");
    expect(methods(h)).toEqual(["showText"]);
    expect(h.calls[0]?.args[0]).toBe("未解锁");
  });

  it("wait → clock.sleep 记录等待", async () => {
    const h = harness();
    const result = await run(h, [b("w1", "wait", { ms: 120 })]);
    expect(result.status).toBe("completed");
    expect(result.waitedMs).toBe(120);
    expect(methods(h)).toEqual(["sleep"]);
  });

  it("variable add → getVariable + setVariable 新值", async () => {
    const h = harness();
    h.player.setVariable("score", 2);
    h.calls.length = 0;
    await run(h, [b("v1", "variable", { key: "score", op: "add", value: 3 })]);
    expect(h.calls[0]).toEqual({ method: "setVariable", args: ["score", 5] });
  });

  it("quest start/complete → quest:* 变量", async () => {
    const h = harness();
    await run(h, [b("q1", "quest", { questId: "demo", op: "start" }),
      b("q2", "quest", { questId: "demo", op: "complete", step: 2 })]);
    expect(h.calls.map((call) => call.args)).toEqual([
      ["quest:demo", 0], ["quest:demo:completed", true], ["quest:demo", 2],
    ]);
  });

  it("move → Move[dir](steps) 传入 moveRoutes，speed 用完恢复", async () => {
    const h = harness();
    await run(h, [b("m1", "move", {
      target: "player", route: [{ dir: "right", steps: 2 }], speed: 5,
    })]);
    expect(h.calls[0]?.method).toBe("moveRoutes");
    expect(h.calls[0]?.args[0]).toEqual([["right", "right"]]);
    expect(h.player.speed).toBe(3);
  });

  it("teleport → teleport({x,y}) + changeDirection", async () => {
    const h = harness();
    await run(h, [b("t1", "teleport", { x: 5, y: 7, direction: "left" })]);
    expect(h.calls).toEqual([
      { method: "teleport", args: [{ x: 5, y: 7 }] },
      { method: "changeDirection", args: ["left"] },
    ]);
  });

  it("changeMap → entrance 映射成字符串", async () => {
    const h = harness();
    await run(h, [b("cm1", "changeMap", { mapId: "map-b", spawn: { entrance: "start" } })]);
    expect(h.calls[0]).toEqual({ method: "changeMap", args: ["map-b", "start"] });
  });

  it("battle → battleBridge.start 触发 onWin", async () => {
    const bridgeCalls: Call[] = [];
    const h = harness({ deps: bridges(bridgeCalls) });
    const result = await run(h, [b("bt1", "battle", {
      enemyId: "slime", onWin: [], onLose: [],
    })]);
    expect(result.status).toBe("completed");
    expect(bridgeCalls[0]).toEqual({ method: "battle.start", args: ["slime"] });
  });
});
