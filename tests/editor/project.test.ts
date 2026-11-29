import { describe, expect, it } from "vitest";
import { createStarterMap, serializeEditorMap } from "../../apps/editor/src/map-model";
import { paintCells } from "../../apps/editor/src/model/map-ops";
import {
  addMap, createStarterBundle, exportTiledJson, fingerprint, getEvents, getLicenses,
  makeEvent, migrateLegacyMap, parseTiledJson, projectFromWizard, removeMap,
} from "../../apps/editor/src/model/project";
import { PLACEHOLDER_TILESET_ID, type MediaIndex } from "../../apps/editor/src/model/types";

function layerData(json: Record<string, unknown>, index: number): number[] {
  const layers = json.layers as Array<{ data: number[] }>;
  return layers[index].data;
}

describe("editor project model", () => {
  it("migrates an M6d single-map draft into the v1 multi-map bundle", () => {
    const legacyText = serializeEditorMap(createStarterMap());
    const bundle = migrateLegacyMap(legacyText);
    const map = bundle.maps["starter-map"];
    expect(bundle.project.editorSchema).toBe(1);
    expect(bundle.project.start.mapId).toBe("starter-map");
    expect(map.width).toBe(20);
    expect(map.height).toBe(15);
    expect(map.layers.find((layer) => layer.id === "ground")?.data[0]).toEqual({ tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "3" });
    expect(map.layers.find((layer) => layer.id === "collision")?.data[0]).toBe(1);
    expect(map.objects.map((object) => object.eventId)).toEqual(["guide", "gate"]);
    expect(Object.keys(bundle.files).sort()).toEqual(["events/gate.json", "events/guide.json"]);
  });

  it("exports painted tiles, collision and event objects as Tiled-compatible JSON", () => {
    const bundle = createStarterBundle();
    const map = bundle.maps[bundle.project.start.mapId];
    const painted = paintCells(map, "ground", [{ x: 5, y: 5 }], { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "2" });
    const blocked = paintCells(painted, "collision", [{ x: 6, y: 5 }], 1);
    const next = { ...bundle, maps: { ...bundle.maps, [map.id]: blocked } };
    const json = exportTiledJson(next, map.id);

    expect(json.width).toBe(20);
    expect(json.height).toBe(15);
    expect(layerData(json, 0)[5 * 20 + 5]).toBe(2);
    expect(layerData(json, 1)[5 * 20 + 6]).toBe(1);
    const events = (json.layers as Array<Record<string, unknown>>)[2];
    expect(Array.isArray(events.objects)).toBe(true);
    expect((events.objects as Array<{ name: string }>).map((object) => object.name)).toContain("向导");
  });

  it("round-trips an exported map through the tolerant importer", () => {
    const bundle = createStarterBundle();
    const map = bundle.maps[bundle.project.start.mapId];
    const painted = paintCells(map, "ground", [{ x: 5, y: 5 }], { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "4" });
    const next = { ...bundle, maps: { ...bundle.maps, [map.id]: painted } };
    const result = parseTiledJson(JSON.stringify(exportTiledJson(next, map.id)), next);
    const imported = result.bundle.maps[map.id];
    expect(imported.width).toBe(20);
    expect(imported.layers.find((layer) => layer.id === "ground")?.data[5 * 20 + 5]).toEqual({ tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "4" });
    expect(imported.objects.map((object) => object.eventId).sort()).toEqual(getEvents(next).map((event) => event.id).sort());
    expect(fingerprint(exportTiledJson(result.bundle, map.id))).toBe(fingerprint(exportTiledJson(next, map.id)));
  });

  it("adds and removes maps together with orphaned event files", () => {
    const bundle = createStarterBundle();
    const added = addMap(bundle, "second-map", "第二张");
    expect(added.project.maps.map((meta) => meta.id)).toEqual(["map-001", "second-map"]);
    const event = makeEvent("temp-event", "临时事件");
    const withEvent = {
      ...added,
      files: { ...added.files, "events/temp-event.json": JSON.stringify(event) },
      maps: {
        ...added.maps,
        "second-map": { ...added.maps["second-map"], objects: [{ id: "obj-temp", eventId: event.id, kind: "point" as const, x: 1, y: 1 }] },
      },
    };
    const removed = removeMap(withEvent, "second-map");
    expect(removed.maps["second-map"]).toBeUndefined();
    expect(removed.files["events/temp-event.json"]).toBeUndefined();
    expect(removed.files["events/event-guide.json"]).toBeDefined();
    expect(() => removeMap(bundle, bundle.project.start.mapId)).toThrow(/start map/i);
  });

  it("registers selected media packs and creates matching tilesets from the wizard", () => {
    const index: MediaIndex = {
      version: 1,
      generatedAt: "2026-01-01T00:00:00.000Z",
      packs: [{ id: "kenney", name: "Kenney", license: "CC0 1.0", source: "Kenney" }],
      assets: [{
        id: "tile-a", kind: "tile", path: "assets/tiles/a.png", mime: "image/png", sha256: "abc",
        pack: "kenney", license: "CC0 1.0", tags: ["terrain"],
      }],
    };
    const bundle = projectFromWizard(
      { title: "Demo", summary: "", slug: "demo", langs: ["zh-CN"], difficulty: "beginner" },
      "blank", index.packs, index,
    );
    expect(bundle.tilesets["ts-kenney"]?.tiles[0]?.tileKey).toBe("tile-a");
    expect(bundle.project.tilesets.some((meta) => meta.id === "ts-kenney")).toBe(true);
    expect(getLicenses(bundle)).toHaveLength(1);
    expect(getLicenses(bundle)[0]?.license).toBe("CC0 1.0");
  });
});
