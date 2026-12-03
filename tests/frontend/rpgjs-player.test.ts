import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createStarterBundle } from "../../apps/editor/src/model/project";
import { parseRpgjsCourse } from "../../apps/web/src/course-preview";
import { fromEditorBundle } from "../../apps/web/src/rpgjs-player/editor-bundle";
import { canEnter, candidatesFor, resolveMapId, spawnFor } from "../../apps/web/src/rpgjs-player/engine";
import {
  RPGJS_PREVIEW_DOCUMENT, RPGJS_PREVIEW_READY, isRpgjsPreviewMessage,
} from "../../src/lib/rpgjs/preview-protocol";

function packAt(path: string): Record<string, string> {
  const root = resolve(process.cwd(), path);
  const pack: Record<string, string> = {};
  const walk = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!prefix && entry.name === "sealed") continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(absolute, relative);
      else pack[relative] = readFileSync(absolute, "utf8");
    }
  };
  walk(root, "");
  return pack;
}

const demoPack = () => packAt("courses/demo");
const scriptFixturePack = () => packAt("tests/fixtures/rpgjs-script");

describe("shared RPGJS player model", () => {
  it("builds the same normalized course from an editor draft", () => {
    const bundle = createStarterBundle();
    const course = fromEditorBundle(bundle);
    const map = course.maps[course.project.start.mapId]!;
    expect(course.events.map((event) => event.id)).toEqual(["event-guide", "event-challenge"]);
    expect(course.project.start.spawn).toEqual({ x: 3, y: 4 });
    expect(canEnter(course, map, 3, 4)).toBe(true);
    expect(canEnter(course, map, 0, 0)).toBe(false);
    expect(resolveMapId(course, "missing")).toBe(course.project.start.mapId);
    expect(spawnFor(course, map.id, { x: 99, y: -4 })).toEqual({ x: map.width - 1, y: 0 });
    expect(candidatesFor("action", map, { x: 3, y: 7, direction: "left" }).map((object) => object.eventId))
      .toEqual(["event-guide"]);
  });

  it("parses every map, event object and tileset from a published pack", () => {
    const course = parseRpgjsCourse(demoPack());
    expect(course.project.title).toBe("CodeQuest 演示课程");
    expect(Object.keys(course.maps)).toEqual(["map-demo"]);
    expect(course.events).toHaveLength(1);
    expect(course.events[0]!.id).toBe("event-mentor");
    expect(course.maps["map-demo"]!.objects.map((object) => object.eventId)).toContain("event-mentor");
    expect(Object.keys(course.tilesets).length).toBeGreaterThan(0);
    expect(course.maps["map-demo"]!.layers.some((layer) => layer.kind === "collision")).toBe(true);
    expect(Object.keys(course.challenges).length).toBeGreaterThan(0);
    expect(course.challenges["ch01_js_hello"]!.template).toContain("console.log");
    expect(course.judges["j_js_hello"]).toMatchObject({ id: "j_js_hello", kind: "oi" });
  });

  it("loads script challenge and judge definitions for the student workbench", () => {
    const course = parseRpgjsCourse(scriptFixturePack());
    expect(course.challenges["script_move"]).toMatchObject({
      id: "script_move",
      lang: "javascript",
      judge: "j_script_move",
    });
    expect(course.judges["j_script_move"]).toMatchObject({ id: "j_script_move", kind: "script" });
    expect((course.judges["j_script_move"] as { cases: unknown[] }).cases).toHaveLength(2);
  });

  it("accepts only versioned RPGJS preview messages with plain data", () => {
    expect(isRpgjsPreviewMessage({ type: RPGJS_PREVIEW_READY, v: 1 })).toBe(true);
    expect(isRpgjsPreviewMessage({
      type: RPGJS_PREVIEW_DOCUMENT,
      v: 1,
      bundle: { project: {}, maps: {}, tilesets: {}, files: {} },
      media: { tile: "data:image/png;base64,AA==" },
    })).toBe(true);
    expect(isRpgjsPreviewMessage({ type: RPGJS_PREVIEW_DOCUMENT, v: 2, bundle: {}, media: {} })).toBe(false);
    expect(isRpgjsPreviewMessage({ type: RPGJS_PREVIEW_DOCUMENT, v: 1, bundle: {}, media: { tile: 3 } })).toBe(false);
  });
});
