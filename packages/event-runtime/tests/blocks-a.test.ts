import { describe, expect, it } from "vitest";
import { runEvent } from "../src/index.js";
import { b, ev, harness, methods } from "./helpers.js";

describe("teacher event blocks: dialog through battle", () => {
  it("dialog calls showText with a recorded effect", async () => {
    const h = harness();
    const result = await runEvent(ev([b("d1", "dialog", { text: "你好", speaker: "导师" })]), h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(result.executed).toEqual(["d1"]);
    expect(methods(result)).toEqual(["showText"]);
    expect(h.calls[0]).toEqual({ method: "showText", args: ["你好", { speaker: "导师" }] });
  });

  it("choice runs the selected branch and records the answer", async () => {
    const h = harness();
    h.host.showChoices = async (prompt, choices) => {
      h.calls.push({ method: "showChoices", args: [prompt, choices] });
      return { value: "yes" };
    };
    const result = await runEvent(ev([b("c1", "choice", {
      prompt: "选择", options: [
        { id: "yes", text: "是", then: [b("n1", "dialog", { text: "好的" })] },
        { id: "no", text: "否", then: [b("n2", "dialog", { text: "遗憾" })] },
      ],
    })]), h.host, h.ctx());
    expect(result.executed).toEqual(["c1", "n1"]);
    expect(methods(result)).toEqual(["showChoices", "showText"]);
    expect(result.effects[1]!.args).toEqual({ text: "好的", speaker: undefined, position: undefined, typewriter: undefined });
  });

  it("choice returning null runs cancel and no option branch", async () => {
    const h = harness();
    const result = await runEvent(ev([b("c1", "choice", {
      prompt: "选择", options: [{ id: "yes", text: "是", then: [b("n1", "dialog", { text: "好的" })] }],
      cancel: [b("x1", "dialog", { text: "取消" })],
    })]), h.host, h.ctx());
    expect(result.executed).toEqual(["c1", "x1"]);
    expect(result.effects[1]!.args).toEqual({ text: "取消", speaker: undefined, position: undefined, typewriter: undefined });
  });

  it("nested branch evaluates conditions exclusively", async () => {
    const h = harness();
    h.vars.set("flag", true);
    const inner = b("b2", "branch", {
      cond: { kind: "not", condition: { kind: "var", key: "other", op: "eq", value: 1 } },
      then: [b("t2", "dialog", { text: "内层真" })], else: [b("f2", "dialog", { text: "内层假" })],
    });
    const result = await runEvent(ev([b("b1", "branch", {
      cond: { kind: "all", conditions: [{ kind: "var", key: "flag", op: "eq", value: true }] },
      then: [inner], else: [b("f1", "dialog", { text: "外层假" })],
    })]), h.host, h.ctx());
    expect(result.executed).toEqual(["b1", "b2", "t2"]);
    expect(result.effects.filter((e) => e.op === "branch").map((e) => e.result))
      .toEqual([{ branch: "then" }, { branch: "then" }]);
  });

  it("gate allow continues, gate deny shows the denial text and stops", async () => {
    const h = harness();
    h.vars.set("ok", 1);
    const allowed = await runEvent(ev([
      b("g1", "gate", { cond: { kind: "var", key: "ok", op: "eq", value: 1 }, denyDialog: "拒绝" }),
      b("d1", "dialog", { text: "继续" }),
    ]), h.host, h.ctx());
    expect(allowed.status).toBe("completed");
    expect(allowed.executed).toEqual(["g1", "d1"]);
    expect(allowed.blockedBy).toBeUndefined();

    h.vars.set("ok", 2);
    const denied = await runEvent(ev([
      b("g1", "gate", { cond: { kind: "var", key: "ok", op: "eq", value: 1 }, denyDialog: "拒绝" }),
      b("d1", "dialog", { text: "继续" }),
    ]), h.host, h.ctx());
    expect(denied.status).toBe("completed");
    expect(denied.blockedBy).toBe("g1");
    expect(denied.executed).toEqual(["g1"]);
    expect(methods(denied)).toEqual(["gate", "showText"]);
  });

  it("wait uses the injected clock and respects the wait budget", async () => {
    const h = harness();
    const sleeps: number[] = [];
    const ok = await runEvent(ev([b("w1", "wait", { ms: 5 }), b("w2", "wait", { ms: 7 })]),
      h.host, h.ctx({ clock: { sleep: async (ms) => { sleeps.push(ms); } } }));
    expect(ok.status).toBe("completed");
    expect(sleeps).toEqual([5, 7]);
    expect(ok.waitedMs).toBe(12);
    const over = await runEvent(ev([b("w1", "wait", { ms: 70 }), b("w2", "wait", { ms: 70 })]),
      h.host, h.ctx({ limits: { maxWaitMs: 100 } }));
    expect(over.status).toBe("failed");
    expect(over.error?.code).toBe("LIMIT_WAIT");
    expect(over.executed).toEqual(["w1", "w2"]);
  });

  it("variable set/add/sub uses host variables", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("v1", "variable", { key: "score", op: "set", value: 10 }),
      b("v2", "variable", { key: "score", op: "add", value: 5 }),
      b("v3", "variable", { key: "score", op: "sub", value: 3 }),
    ]), h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(h.vars.get("score")).toBe(12);
    expect(result.effects.filter((e) => e.op === "setVariable").map((e) => e.args.value)).toEqual([10, 5, 3]);
  });

  it("quest start/advance/complete writes step state through setVariable", async () => {
    const h = harness();
    const result = await runEvent(ev([
      b("q1", "quest", { questId: "q-demo", op: "start" }),
      b("q2", "quest", { questId: "q-demo", op: "advance" }),
      b("q3", "quest", { questId: "q-demo", op: "complete" }),
    ]), h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(h.vars.get("quest:q-demo")).toBe(1);
    expect(h.vars.get("quest:q-demo:completed")).toBe(true);
    expect(result.effects.filter((e) => e.op === "quest")).toHaveLength(3);
  });

  it("move, teleport and changeMap map to their host methods", async () => {
    const h = harness();
    const route = [{ dir: "up", steps: 2 }];
    const result = await runEvent(ev([
      b("m1", "move", { target: "player", route }),
      b("m2", "move", { target: "npc-1", route, speed: 2 }),
      b("t1", "teleport", { x: 3, y: 4, direction: "left" }),
      b("cm1", "changeMap", { mapId: "town", spawn: { entrance: "north" } }),
    ]), h.host, h.ctx());
    expect(result.status).toBe("completed");
    expect(methods(result)).toEqual(["movePlayer", "moveEvent", "teleport", "changeMap"]);
    expect(h.calls.map((c) => c.method)).toEqual(["movePlayer", "moveEvent", "teleport", "changeMap"]);
  });

  it("battle executes onWin or onLose based on the host outcome", async () => {
    const h = harness();
    const branches = {
      onWin: [b("win1", "dialog", { text: "胜利" })],
      onLose: [b("lose1", "dialog", { text: "失败" })],
    };
    const win = await runEvent(ev([b("bt1", "battle", { enemyId: "slime", ...branches })]), h.host, h.ctx());
    expect(win.executed).toEqual(["bt1", "win1"]);
    expect(win.effects[1]).toMatchObject({ op: "battle-outcome", result: { outcome: "win" } });
    h.host.startBattle = async () => ({ outcome: "lose" });
    const lose = await runEvent(ev([b("bt1", "battle", { enemyId: "slime", ...branches })]), h.host, h.ctx());
    expect(lose.executed).toEqual(["bt1", "lose1"]);
  });
});
