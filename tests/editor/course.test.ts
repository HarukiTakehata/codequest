import { describe, expect, it } from "vitest";
import type { CourseDetailResponse } from "../../apps/editor/src/api";
import { bundleFromCourseDetail } from "../../apps/editor/src/model/course";
import { mediaUrl, registerCourseMedia } from "../../apps/editor/src/model/media";
import { mergeIssues } from "../../apps/editor/src/model/validate";
import type { EditorMap, EditorTileset, ProjectJson, ValidationIssue } from "../../apps/editor/src/model/types";
import { buildEditorBundle } from "../../src/lib/editor/build";
import type { MediaCatalog } from "../../src/lib/editor/validate";

const project: ProjectJson = {
  editorSchema: 1,
  id: "course-1",
  slug: "course-1",
  title: "示例课程",
  summary: "",
  langs: ["zh-CN"],
  difficulty: "beginner",
  version: "0.1.0",
  engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
  start: { mapId: "map-001", spawn: { x: 0, y: 0 }, spawnDirection: "down" },
  maps: [{ id: "map-001", name: "地图", file: "maps/map-001.tmx", width: 2, height: 1 }],
  tilesets: [{ id: "placeholder", name: "占位", file: "tilesets/placeholder.tsx", tileWidth: 16, tileHeight: 16, imageMediaId: "town/house" }],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const detail: CourseDetailResponse = {
  course: { id: "course-1", slug: "course-1", title: "示例课程", version: "0.1.0", updatedAt: "2026-01-01T00:00:00.000Z", canEdit: true, status: "published" },
  project,
  contentFiles: {
    "project.json": JSON.stringify(project),
    "maps/map-001.tmx": `<?xml version="1.0"?><map width="2" height="1" tilewidth="16" tileheight="16">
      <layer id="ground" name="ground"><data encoding="csv">1,2</data></layer>
      <layer id="collision" name="collision"><data encoding="csv">0,1</data></layer>
      <objectgroup name="events"><object eventId="event-guide" x="16" y="0"/></objectgroup>
    </map>`,
    "tilesets/placeholder.tsx": `<?xml version="1.0"?><tileset name="占位" tilewidth="16" tileheight="16" columns="2">
      <image source="../media/town/house.png" width="32" height="16"/>
      <tile id="0"></tile>
      <tile id="1"><properties><property name="collision" type="bool" value="true"/></properties></tile>
    </tileset>`,
    "sealed/challenges/ch-1.json": `{"token":"secret"}`,
    "media/hash.png": "binary-must-not-be-loaded",
  },
  media: [{ mediaId: "town/house", path: "media/town/house.png", mime: "image/png", size: 64, sha256: "sha" }],
};

describe("remote course loading", () => {
  it("rebuilds structured maps/tilesets and drops sealed or binary files", () => {
    const bundle = bundleFromCourseDetail(detail);
    expect(Object.keys(bundle.maps)).toEqual(["map-001"]);
    expect(bundle.maps["map-001"]!.layers[0]!.data).toEqual([
      { tilesetId: "placeholder", tileKey: "1" },
      { tilesetId: "placeholder", tileKey: "2" },
    ]);
    expect(bundle.maps["map-001"]!.layers[1]!.data).toEqual([0, 1]);
    expect(bundle.maps["map-001"]!.objects[0]!.eventId).toBe("event-guide");
    expect(bundle.tilesets["placeholder"]!.imageMediaId).toBe("town/house");
    expect(bundle.tilesets["placeholder"]!.columns).toBe(2);
    expect(bundle.tilesets["placeholder"]!.tiles[1]!.collision).toBe(true);
    expect(Object.keys(bundle.files)).toEqual([]);
  });

  it("merges local and remote issues without duplicating identical codes", () => {
    const issue = (code: string): ValidationIssue => ({ code, severity: "error", path: "project.json", message: code });
    const merged = mergeIssues([issue("A"), issue("B")], [issue("A"), issue("C")]);
    expect(merged.map((item) => item.code)).toEqual(["A", "B", "C"]);
  });
});

const sha = "a".repeat(64);
const mediaId = "kenney/tiny-town/tilesheet";
const atlasProject: ProjectJson = {
  editorSchema: 1,
  id: "atlas-course", slug: "atlas-course", title: "图集往返", summary: "", langs: ["zh-CN"],
  difficulty: "beginner", version: "0.1.0", engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
  start: { mapId: "map-atlas", spawn: { x: 0, y: 0 }, spawnDirection: "down" },
  maps: [{ id: "map-atlas", name: "图集地图", file: "maps/map-atlas.tmx", width: 4, height: 2 }],
  tilesets: [
    { id: "ts-atlas", name: "Kenney Town", file: "tilesets/ts-atlas.tsx", tileWidth: 16, tileHeight: 16, imageMediaId: mediaId },
    { id: "ts-ui", name: "UI", file: "tilesets/ts-ui.tsx", tileWidth: 16, tileHeight: 16 },
  ],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};
const atlasTilesets: Record<string, EditorTileset> = {
  "ts-atlas": {
    schemaVersion: 1, id: "ts-atlas", name: "Kenney Town", tileWidth: 16, tileHeight: 16,
    imageMediaId: mediaId, columns: 8, rows: 4, margin: 0, spacing: 2,
    tiles: [
      { tileKey: "tile-0042", x: 128, y: 48, collision: true },
      { tileKey: "tile-0007", x: 16, y: 16, collision: false },
      { tileKey: "tile-1001", x: 240, y: 112, collision: true },
    ],
  },
  "ts-ui": {
    schemaVersion: 1, id: "ts-ui", name: "UI", tileWidth: 16, tileHeight: 16, columns: 2, rows: 2,
    tiles: [
      { tileKey: "ui-close", x: 0, y: 0, collision: false },
      { tileKey: "ui-open", x: 16, y: 0, collision: false },
    ],
  },
};
const atlasMap: EditorMap = {
  schemaVersion: 1, id: "map-atlas", name: "图集地图", width: 4, height: 2, tileWidth: 16, tileHeight: 16,
  layers: [
    {
      id: "ground", name: "ground", kind: "tiles", visible: true, opacity: 1,
      data: [
        { tilesetId: "ts-atlas", tileKey: "tile-0042" }, { tilesetId: "ts-ui", tileKey: "ui-close" }, null, null,
        { tilesetId: "ts-atlas", tileKey: "tile-1001" }, { tilesetId: "ts-atlas", tileKey: "tile-0007" }, null, { tilesetId: "ts-ui", tileKey: "ui-open" },
      ],
    },
    { id: "detail-1", name: "detail-1", kind: "tiles", visible: false, opacity: 0.5, data: Array(8).fill(null) },
    { id: "collision", name: "collision", kind: "collision", visible: true, opacity: 1, data: [0, 1, 0, 0, 1, 0, 0, 0] },
  ],
  objects: [{ id: "obj-1", eventId: "event-guide", kind: "point", x: 2, y: 1 }],
};

describe("Kenney 图集工程往返", () => {
  it("TSX 精确属性 + GID 映射在 build → 详情 → 还原后逐项相等", async () => {
    const catalog: MediaCatalog = new Map([[mediaId, {
      mediaId, path: `media/${sha}.png`, mime: "image/png", size: 64, sha256: sha,
      license: { schemaVersion: 1, id: "lic-atlas", asset: mediaId, license: "CC0-1.0", author: "Kenney", source: "local:test", registeredAt: "2026-01-01T00:00:00.000Z" },
    }]]);
    const built = await buildEditorBundle({
      files: {
        "events/event-guide.json": JSON.stringify({
          schemaVersion: 1, id: "event-guide", name: "引导", trigger: { on: "action" }, mode: "shared",
          blocks: [{ id: "b-dialog", type: "dialog", text: "欢迎" }],
        }),
      },
      project: atlasProject, maps: { "map-atlas": atlasMap }, tilesets: atlasTilesets,
    }, catalog);
    const tsx = built.generatedFiles["tilesets/ts-atlas.tsx"]!;
    expect(tsx).toContain('name="imageMediaId" type="string" value="kenney/tiny-town/tilesheet"');
    expect(tsx).toContain('name="tileKey" type="string" value="tile-0042"');
    expect(tsx).toContain('name="atlasX" type="int" value="128"');
    expect(built.generatedFiles["maps/map-atlas.tmx"]).toContain("<data encoding=\"csv\">1,4,0,0,3,2,0,5</data>");

    const restored = bundleFromCourseDetail({
      course: detail.course,
      project: atlasProject,
      contentFiles: {
        "project.json": JSON.stringify(atlasProject),
        "tilesets/ts-atlas.tsx": tsx,
        "tilesets/ts-ui.tsx": built.generatedFiles["tilesets/ts-ui.tsx"]!,
        "maps/map-atlas.tmx": built.generatedFiles["maps/map-atlas.tmx"]!,
        "events/event-guide.json": JSON.stringify({
          schemaVersion: 1, id: "event-guide", name: "引导", trigger: { on: "action" }, mode: "shared",
          blocks: [{ id: "b-dialog", type: "dialog", text: "欢迎" }],
        }),
      },
      media: [{ mediaId, path: `media/${sha}.png`, mime: "image/png", size: 64, sha256: sha }],
    });
    expect(restored.project).toEqual(atlasProject);
    expect(restored.tilesets).toEqual(atlasTilesets);
    expect(restored.maps["map-atlas"]).toEqual(atlasMap);
  });

  it("课程媒体 sha 构造同源编辑器缩略图 URL，不热链第三方", () => {
    registerCourseMedia("course-1", [{ mediaId: "pic", path: `media/${sha}.png`, sha256: sha }]);
    expect(mediaUrl(`media/${sha}.png`, "https://test.local/editor/"))
      .toBe(`https://test.local/api/v1/editor/courses/course-1/media/${sha}`);
  });
});
