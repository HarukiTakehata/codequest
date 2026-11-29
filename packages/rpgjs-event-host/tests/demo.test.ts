import { describe, expect, it } from "vitest";
import demoEvent from "../../../courses/demo/events/event-mentor.json";
import type { EventJson, RunResult } from "../../event-runtime/src/index.js";
import { registerEvent } from "../src/index.js";
import { bridges, harness, type Call } from "./helpers.js";

describe("真实课程事件", () => {
  it("courses/demo/events/event-mentor.json 经 fake host 完整跑通", async () => {
    const h = harness();
    const bridgeCalls: Call[] = [];
    let result: RunResult | undefined;
    const def = registerEvent(demoEvent as EventJson, h.player, {
      room: {}, map: h.map, ...bridges(bridgeCalls), onResult: (value) => { result = value; },
    });
    const action = (def as unknown as Record<string, (player?: unknown) => Promise<void>>).onAction;
    expect(typeof action).toBe("function");
    await action?.(h.player);

    expect(result?.status).toBe("completed");
    expect(result?.error).toBeUndefined();
    expect(result?.effects.filter((effect) => effect.op === "openChallenge")).toHaveLength(12);
    expect(result?.effects.filter((effect) => effect.op === "verifyToken")).toHaveLength(5);
    expect(result?.effects.at(-1)?.op).toBe("complete");
    expect(bridgeCalls.filter((call) => call.method === "challenge.open")).toHaveLength(12);
    expect(bridgeCalls.filter((call) => call.method === "token.verifyToken")).toHaveLength(5);
    expect(h.calls[0]?.method).toBe("showText");
  });
});
