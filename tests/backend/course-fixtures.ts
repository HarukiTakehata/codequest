import type { CoursePack } from "../../src/lib/course";

export const demoMap = `<?xml version="1.0" encoding="UTF-8"?>
<map version="1.10" orientation="orthogonal" width="5" height="5" tilewidth="16" tileheight="16">
 <layer id="1" name="ground" width="5" height="5"><data encoding="csv">1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1</data></layer>
</map>\n`;

export function rpgjsPack(project: Record<string, unknown> = {}): CoursePack {
  return {
    "project.json": JSON.stringify({
      editorSchema: 1,
      id: "demo",
      slug: "demo",
      title: "演示课程",
      summary: "RPGJS 测试课程",
      langs: ["javascript"],
      difficulty: "beginner",
      version: "0.1.0",
      engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
      start: { mapId: "map-demo", spawn: { x: 1, y: 1 }, spawnDirection: "down" },
      maps: [{ id: "map-demo", name: "演示地图", file: "maps/map-demo.tmx", width: 5, height: 5 }],
      tilesets: [],
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
      ...project,
    }),
    "maps/map-demo.tmx": demoMap,
  };
}
