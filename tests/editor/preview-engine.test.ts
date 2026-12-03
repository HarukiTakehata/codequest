import { describe, expect, it } from "vitest";
import type { EventHost, EventJson, RunContext } from "@codequest/event-runtime";
import { PLACEHOLDER_TILESET_ID, type EditorBundle } from "../../apps/editor/src/model/types";
import { createStarterBundle } from "../../apps/editor/src/model/project";
import { setTileCollision } from "../../apps/editor/src/model/map-ops";
import {
  actionTargets, canEnter, candidatesFor, insideZone, onceKey, resolveMapId, runPlayerEvent,
  shouldRun, spawnFor, type TriggerContext,
} from "../../apps/web/src/rpgjs-player/engine";
import { fromEditorBundle } from "../../apps/web/src/rpgjs-player/editor-bundle";

function event(id: string, on: EventJson["trigger"]["on"] = "action", once?: boolean): EventJson {
  return {
    schemaVersion: 1, id, name: id,
    trigger: on === "action" ? { on } : { on, ...(once === undefined ? {} : { once }) },
    mode: "shared",
    blocks: [{ id: `b-${id}`, type: "dialog", text: "hi" }],
  };
}

function context(kind: TriggerContext["kind"], x: number, y: number): TriggerContext {
  return { kind, object: { id: "obj", eventId: "e", kind: kind === "enterZone" ? "zone" : "point", x, y, width: 2, height: 2 }, current: { x, y } };
}

describe("editor run preview engine", () => {
  const bundle: EditorBundle = createStarterBundle();
  const course = fromEditorBundle(bundle);
  const map = course.maps[course.project.start.mapId]!;

  it("blocks bounds, collision cells and per-tile collision, but never zones", () => {
    expect(canEnter(course, map, 3, 4)).toBe(true);
    expect(canEnter(course, map, -1, 4)).toBe(false);
    expect(canEnter(course, map, 0, 0)).toBe(false);
    expect(canEnter(course, map, 20, 4)).toBe(false);
    const withTileCollision = fromEditorBundle(setTileCollision(bundle, { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "1" }, true));
    expect(canEnter(withTileCollision, map, 3, 4)).toBe(false);
    const zone = { id: "z", eventId: "e", kind: "zone" as const, x: 2, y: 2, width: 2, height: 2 };
    expect(insideZone(zone, { x: 3, y: 3 })).toBe(true);
    expect(insideZone(zone, { x: 4, y: 3 })).toBe(false);
    expect(canEnter(course, map, 2, 2)).toBe(true);
  });

  it("selects action targets by facing, then current tile", () => {
    expect(actionTargets(map, { x: 3, y: 7, direction: "left" }).map((object) => object.eventId)).toEqual(["event-guide"]);
    expect(actionTargets(map, { x: 16, y: 7, direction: "right" }).map((object) => object.eventId)).toEqual(["event-challenge"]);
    expect(candidatesFor("touch", map, { x: 3, y: 7, direction: "down" })).toHaveLength(1);
    expect(candidatesFor("enterZone", map, { x: 3, y: 7, direction: "down" })).toHaveLength(0);
  });

  it("matches each trigger and deduplicates once triggers", () => {
    const seen = new Set<string>();
    expect(shouldRun(event("a"), context("action", 3, 7), seen)).toBe(true);
    expect(shouldRun(event("t", "touch"), { ...context("touch", 3, 7), previous: { x: 3, y: 6 } }, seen)).toBe(true);
    expect(shouldRun(event("t", "touch"), { ...context("touch", 3, 7), previous: { x: 3, y: 7 } }, seen)).toBe(false);
    expect(shouldRun(event("z", "enterZone"), { ...context("enterZone", 3, 7), previous: { x: 5, y: 5 } }, seen)).toBe(true);
    expect(shouldRun(event("z", "enterZone"), { ...context("enterZone", 3, 7), previous: { x: 3, y: 7 } }, seen)).toBe(false);
    expect(shouldRun(event("auto", "autorun"), { ...context("autorun", 3, 7), mapEntry: true }, seen)).toBe(true);
    expect(shouldRun(event("auto"), { ...context("autorun", 3, 7), mapEntry: true }, seen)).toBe(false);
    const once = event("once", "autorun", true);
    expect(onceKey(once, "autorun")).toBe("autorun:once");
    expect(shouldRun(once, { ...context("autorun", 3, 7), mapEntry: true }, seen)).toBe(true);
    expect(shouldRun(once, { ...context("autorun", 3, 7), mapEntry: true }, new Set(["autorun:once"]))).toBe(false);
  });

  it("resolves map changes and named entrances with clamped spawns", () => {
    expect(resolveMapId(course, "missing")).toBe(course.project.start.mapId);
    expect(spawnFor(course, map.id, { x: 5, y: 6 })).toEqual({ x: 5, y: 6 });
    expect(spawnFor(course, map.id, { x: 99, y: -4 })).toEqual({ x: map.width - 1, y: 0 });
    const withEntrance = fromEditorBundle({
      ...bundle,
      project: { ...bundle.project, maps: bundle.project.maps.map((meta) => meta.id === map.id
        ? { ...meta, entrances: [{ name: "back", x: 7, y: 8 }] } : meta) },
    });
    expect(spawnFor(withEntrance, map.id, { entrance: "back" })).toEqual({ x: 7, y: 8 });
    expect(spawnFor(withEntrance, map.id, { entrance: "unknown" })).toEqual(course.project.start.spawn);
  });

  it("emits no effects after abort", async () => {
    const emitted: Array<Array<{ blockId: string }>> = [];
    const controller = new AbortController();
    const ctx: RunContext = { signal: controller.signal, clock: { sleep: () => Promise.resolve() } };
    let release = (): void => {};
    const host = {
      showText: () => new Promise((resolve) => { release = () => resolve("late"); }),
    } as unknown as EventHost;
    const pending = runPlayerEvent(event("dialog"), host, ctx, (effects) => { emitted.push(effects); });
    controller.abort();
    release();
    const result = await pending;
    expect(result.status).toBe("aborted");
    expect(result.effects).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it("emits effects for a completed local run", async () => {
    const emitted: string[] = [];
    const host = { showText: async () => true } as unknown as EventHost;
    const ctx: RunContext = { signal: new AbortController().signal, clock: { sleep: () => Promise.resolve() } };
    const result = await runPlayerEvent(event("ok"), host, ctx, (effects) => {
      emitted.push(...effects.map((entry) => `${entry.blockId}:${entry.op}`));
    });
    expect(result.status).toBe("completed");
    expect(emitted).toEqual(["b-ok:showText"]);
  });
});
