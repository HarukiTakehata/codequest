import { describe, expect, it } from "vitest";
import { z } from "zod";
import { builtin } from "../helpers/sqlite-d1";

interface FileSystem {
  existsSync(path: string): boolean;
  lstatSync(path: string): { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean };
  mkdtempSync(prefix: string): string;
  mkdirSync(path: string, options?: { recursive?: boolean }): void;
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: "utf8"): string;
  readdirSync(path: string, options: { withFileTypes: true }): Array<{
    name: string;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
  writeFileSync(path: string, data: Uint8Array | string): void;
}
interface Crypto {
  createHash(algorithm: string): {
    update(data: Uint8Array): { digest(encoding: "hex"): string };
  };
}
interface ChildProcess {
  spawnSync(command: string, args: string[], options: { encoding: string; timeout: number; cwd: string }): {
    status: number | null;
    stdout: string;
    stderr: string;
  };
}

const fs = builtin<FileSystem>("node:fs");
const crypto = builtin<Crypto>("node:crypto");
const { execPath } = builtin<{ execPath: string }>("node:process");
const { spawnSync } = builtin<ChildProcess>("node:child_process");
const { join, relative, sep } = builtin<typeof import("node:path")>("node:path");
const { fileURLToPath } = builtin<typeof import("node:url")>("node:url");
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const scriptPath = join(repositoryRoot, "scripts/import-kenney-assets.mjs");

const lowercasePath = /^assets\/kenney\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/[a-z0-9-]+\.(?:png|ogg|mp3|wav|ttf)$/;
const lowercaseId = /^kenney\/[a-z0-9-]+(?:\/[a-z0-9-]+)+$/;
const lowercaseTag = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const digest = /^[a-f0-9]{64}$/;
const atlasSchema = z.object({
  sheet: z.string().regex(lowercasePath),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
}).strict();
const assetCore = {
  id: z.string().regex(lowercaseId),
  path: z.string().regex(lowercasePath),
  sha256: z.string().regex(digest),
  pack: z.string().regex(/^kenney-[a-z0-9-]+$/),
  license: z.literal("CC0-1.0"),
  tags: z.array(z.string().regex(lowercaseTag)),
};
const imageCore = {
  ...assetCore,
  mime: z.literal("image/png"),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  atlas: atlasSchema.optional(),
};
const mediaIndexSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  packs: z.array(z.object({
    id: z.string().regex(/^kenney-[a-z0-9-]+$/),
    name: z.string().min(1),
    license: z.literal("CC0-1.0"),
    source: z.literal("kenney.nl"),
    homepage: z.string().url(),
    zipSha256: z.string().regex(digest),
  }).strict()).min(1),
  assets: z.array(z.union([
    z.object({ ...imageCore, kind: z.literal("tile") }).strict(),
    z.object({ ...imageCore, kind: z.literal("tilesheet") }).strict(),
    z.object({ ...imageCore, kind: z.literal("ui") }).strict(),
    z.object({ ...assetCore, kind: z.literal("audio"), mime: z.enum(["audio/ogg", "audio/mpeg", "audio/wav"]) }).strict(),
    z.object({ ...assetCore, kind: z.literal("font"), mime: z.literal("font/ttf") }).strict(),
  ])).min(1),
}).strict();

type MediaIndex = z.infer<typeof mediaIndexSchema>;
type MediaAsset = MediaIndex["assets"][number];
type AtlasManifest = {
  version: number;
  pack: string;
  sheet: string;
  tileWidth: number;
  tileHeight: number;
  spacingX: number;
  spacingY: number;
  columns: number;
  rows: number;
  frames: Array<{ id: string; path: string; x: number; y: number; w: number; h: number }>;
};

const mediaIndex = mediaIndexSchema.parse(JSON.parse(fs.readFileSync(join(repositoryRoot, "assets/media-index.json"), "utf8")));

function hash(bytes: Uint8Array) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function pngDimensions(bytes: Uint8Array) {
  expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
}

function walk(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const files: string[] = [];
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(relative(root, path).split(sep).join("/"));
      else throw new Error(`测试拒绝非普通文件: ${path}`);
    }
  };
  visit(root);
  return files.sort();
}

function runImport(source: string, outputRoot: string, dryRun = false) {
  const args = [scriptPath, "--source", source, "--output", outputRoot];
  if (dryRun) args.push("--dry-run");
  const result = spawnSync(execPath, args, { encoding: "utf8", timeout: 60_000, cwd: repositoryRoot });
  if (result.status !== 0 && !dryRun) throw new Error(`导入失败 (${result.status}): ${result.stderr}\n${result.stdout}`);
  return { ...result, json: JSON.parse(result.stdout) as Record<string, unknown> };
}

const encoder = new TextEncoder();
const transparentPixel = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));
const licenseText = "License: Creative Commons Zero, CC0\nCreated/distributed by Kenney (www.kenney.nl)\n";
const oneTileSheet = (size: number) => encoder.encode(
  `Tilesheet information:\nTile size • ${size}px × ${size}px\nSpace between tiles • 0px × 0px\n` +
  "Total tiles (horizontal) • 1 tiles\nTotal tiles (vertical) • 1 tiles\nTotal tiles in sheet • 1 tiles\n",
);

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let value = 0; value < 256; value += 1) {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    table[value] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function uint16(value: number) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return bytes;
}

function uint32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

/** Tiny deterministic stored ZIP writer used only by the portable idempotence fixture. */
function writeZip(path: string, entries: Array<{ name: string; data: Uint8Array }>) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const checksum = crc32(entry.data);
    const local = concat([
      uint32(0x04034b50), uint16(20), uint16(0x800), uint16(0), uint16(0), uint16(0),
      uint32(checksum), uint32(entry.data.length), uint32(entry.data.length), uint16(name.length), uint16(0), name, entry.data,
    ]);
    localParts.push(local);
    centralParts.push(concat([
      uint32(0x02014b50), uint16(20), uint16(20), uint16(0x800), uint16(0), uint16(0), uint16(0),
      uint32(checksum), uint32(entry.data.length), uint32(entry.data.length), uint16(name.length),
      uint16(0), uint16(0), uint16(0), uint16(0), uint32(0), uint32(offset), name,
    ]));
    offset += local.length;
  }
  const central = concat(centralParts);
  const eocd = concat([
    uint32(0x06054b50), uint16(0), uint16(0), uint16(entries.length), uint16(entries.length),
    uint32(central.length), uint32(offset), uint16(0),
  ]);
  fs.writeFileSync(path, concat([...localParts, central, eocd]));
}

const fixturePacks = [
  "tiny-city", "tiny-factory", "tiny-farm", "tiny-town", "minimap-pack",
  "pixel-platformer-blocks", "roguelike-indoors", "toon-characters",
  "ui-pack-pixel-adventure", "ui-pack-space-expansion",
  "casino-audio", "digital-audio", "impact-sounds", "interface-sounds", "music-jingles", "rpg-audio", "ui-audio",
] as const;

function createSourceFixture(root: string) {
  const source = join(root, "source");
  fs.mkdirSync(source, { recursive: true });
  for (const pack of fixturePacks) {
    const entries = [
      { name: "License.txt", data: encoder.encode(licenseText) },
      { name: "Preview.png", data: transparentPixel },
      { name: "Sample.png", data: transparentPixel },
    ];
    if (pack.startsWith("tiny-")) {
      entries.push(
        { name: "Tilemap/tilemap.png", data: transparentPixel },
        { name: "Tilemap/tilemap_packed.png", data: transparentPixel },
        { name: "Tiles/tile_0000.png", data: transparentPixel },
        { name: "Tilesheet.txt", data: oneTileSheet(1) },
      );
    } else if (pack === "minimap-pack") {
      entries.push({ name: "Tilesheet.txt", data: oneTileSheet(1) });
      for (const style of ["A", "B", "C", "D", "E", "F"]) entries.push(
        { name: `Tilemap/Style ${style}/tilemap.png`, data: transparentPixel },
        { name: `Tilemap/Style ${style}/tilemap_packed.png`, data: transparentPixel },
        { name: `Tiles/Style ${style}/tile_0000.png`, data: transparentPixel },
      );
    } else if (pack === "pixel-platformer-blocks") {
      entries.push({ name: "Tilesheet.txt", data: oneTileSheet(1) });
      for (const style of ["Marble", "Rock", "Sand", "Stone"]) entries.push(
        { name: `Tilemap/${style.toLowerCase()}.png`, data: transparentPixel },
        { name: `Tilemap/${style.toLowerCase()}_packed.png`, data: transparentPixel },
        { name: `Tiles/${style}/tile_0000.png`, data: transparentPixel },
      );
    } else if (pack === "roguelike-indoors") {
      entries.push(
        { name: "Tilesheets/tilesheetInfo.txt", data: encoder.encode("TILE SIZE: 1 x 1\nMARGIN: 0\n") },
        { name: "Tilesheets/roguelikeIndoor_transparent.png", data: transparentPixel },
        { name: "Tilesheets/roguelikeIndoor_magenta.png", data: transparentPixel },
      );
    } else if (pack === "toon-characters") {
      entries.push(
        { name: "Robot/PNG/Poses/character_robot_idle.png", data: transparentPixel },
        { name: "Robot/Tilesheet/character_robot_sheet.png", data: transparentPixel },
      );
    } else if (pack === "ui-pack-pixel-adventure") {
      entries.push(
        { name: "Tiles/Small tiles/Thick outline/tile_0000.png", data: transparentPixel },
        { name: "Tilesheets/Small tiles/Thick outline/tilemap.png", data: transparentPixel },
        { name: "Tilesheets/Small tiles/Thick outline/tilemap_packed.png", data: transparentPixel },
        { name: "Tilesheets/Small tiles/Tilesheet.txt", data: oneTileSheet(1) },
      );
    } else if (pack === "ui-pack-space-expansion") {
      entries.push(
        { name: "PNG/Blue/Default/button.png", data: transparentPixel },
        { name: "Vector/Blue/button.svg", data: encoder.encode("<svg xmlns=\"http://www.w3.org/2000/svg\"/>") },
        { name: "Font/Kenney Future.ttf", data: encoder.encode("font-fixture") },
      );
    } else {
      entries.push(
        { name: "Audio/click.ogg", data: encoder.encode("OggSfixture") },
        { name: "Preview.ogg", data: encoder.encode("OggSpreview") },
      );
    }
    writeZip(join(source, `kenney_${pack}.zip`), entries);
  }
  return source;
}

function snapshot(root: string, normalizeIndex: boolean) {
  const result = new Map<string, string>();
  for (const path of walk(root)) {
    const bytes = fs.readFileSync(join(root, path));
    if (normalizeIndex && path === "assets/media-index.json") {
      const value = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
      delete value.generatedAt;
      result.set(path, JSON.stringify(value));
    } else result.set(path, hash(bytes));
  }
  return result;
}

describe("Kenney 媒体索引", () => {
  it("严格符合 PLAN v0 schema，17 个包与 3962 个条目", () => {
    expect(mediaIndex.version).toBe(1);
    expect(mediaIndex.packs).toHaveLength(17);
    expect(mediaIndex.assets).toHaveLength(3962);
    expect(new Set(mediaIndex.packs.map((pack) => pack.id)).size).toBe(17);
    // Pixel Adventure 的 504 张 Tiles/ PNG 现在也是可拼图块，ui 仅保留给非图块元素。
    expect(mediaIndex.assets.reduce<Record<string, number>>((counts, asset) => {
      counts[asset.kind] = (counts[asset.kind] ?? 0) + 1;
      return counts;
    }, {})).toEqual({ audio: 533, tile: 1992, tilesheet: 19, ui: 1416, font: 2 });
  });

  it("每个 tilesheet 都有真实尺寸的 tile 切片，atlas 不越界且不等于整表", () => {
    const sheets = mediaIndex.assets.filter((asset) => asset.kind === "tilesheet");
    const expected: Record<string, readonly [number, number, number]> = {
      "kenney/tiny-city/tilemap": [132, 16, 16],
      "kenney/tiny-factory/tilemap": [132, 16, 16],
      "kenney/tiny-farm/tilemap": [132, 16, 16],
      "kenney/tiny-town/tilemap": [132, 16, 16],
      "kenney/minimap-pack/style-a-tilemap": [25, 8, 8],
      "kenney/minimap-pack/style-b-tilemap": [25, 8, 8],
      "kenney/minimap-pack/style-c-tilemap": [25, 8, 8],
      "kenney/minimap-pack/style-d-tilemap": [25, 8, 8],
      "kenney/minimap-pack/style-e-tilemap": [25, 8, 8],
      "kenney/minimap-pack/style-f-tilemap": [25, 8, 8],
      "kenney/pixel-platformer-blocks/style-marble-tilemap": [81, 18, 18],
      "kenney/pixel-platformer-blocks/style-rock-tilemap": [81, 18, 18],
      "kenney/pixel-platformer-blocks/style-sand-tilemap": [81, 18, 18],
      "kenney/pixel-platformer-blocks/style-stone-tilemap": [81, 18, 18],
      "kenney/roguelike-indoors/roguelike-indoor-tilemap": [486, 16, 16],
      "kenney/ui-pack-pixel-adventure/large-tiles-thick-outline-tilemap": [91, 32, 32],
      "kenney/ui-pack-pixel-adventure/large-tiles-thin-outline-tilemap": [91, 32, 32],
      "kenney/ui-pack-pixel-adventure/small-tiles-thick-outline-tilemap": [161, 16, 16],
      "kenney/ui-pack-pixel-adventure/small-tiles-thin-outline-tilemap": [161, 16, 16],
    };
    expect(Object.keys(expected)).toHaveLength(sheets.length);
    for (const sheet of sheets) {
      const [count, tileWidth, tileHeight] = expected[sheet.id] ?? [];
      expect(count, `缺少 tilesheet 期望值: ${sheet.id}`).toBeGreaterThan(0);
      const slices = mediaIndex.assets.filter((asset): asset is Extract<MediaAsset, { kind: "tile" }> =>
        asset.kind === "tile" && "atlas" in asset && Boolean(asset.atlas) && asset.atlas?.sheet === sheet.path);
      expect(slices, sheet.id).toHaveLength(count);
      for (const slice of slices) {
        const atlas = "atlas" in slice ? slice.atlas : undefined;
        expect(atlas, slice.id).toBeDefined();
        if (!atlas) continue;
        expect([atlas.w, atlas.h], slice.id).toEqual([tileWidth, tileHeight]);
        expect([slice.width, slice.height], slice.id).toEqual([tileWidth, tileHeight]);
        expect(atlas.x + atlas.w <= sheet.width && atlas.y + atlas.h <= sheet.height, slice.id).toBe(true);
        expect(atlas.w === sheet.width || atlas.h === sheet.height, slice.id).toBe(false);
      }
    }
  });

  it("id 与 path 全局唯一，kind/pack/license 合法且引用稳定", () => {
    const packIds = new Set(mediaIndex.packs.map((pack) => pack.id));
    expect(new Set(mediaIndex.assets.map((asset) => asset.id)).size).toBe(mediaIndex.assets.length);
    expect(new Set(mediaIndex.assets.map((asset) => asset.path)).size).toBe(mediaIndex.assets.length);
    for (const asset of mediaIndex.assets) {
      expect(packIds.has(asset.pack)).toBe(true);
      expect(asset.license).toBe("CC0-1.0");
      expect(asset.path.startsWith(`assets/kenney/${asset.pack.slice("kenney-".length)}/`)).toBe(true);
      expect(["tile", "tilesheet", "ui", "audio", "font"]).toContain(asset.kind);
    }
  });

  it("所有 sha256、文件存在性、PNG 尺寸和 atlas 坐标均匹配", () => {
    const assetsByPath = new Map(mediaIndex.assets.map((asset) => [asset.path, asset]));
    const mismatches: string[] = [];
    for (const asset of mediaIndex.assets) {
      const path = join(repositoryRoot, asset.path);
      if (!fs.existsSync(path)) {
        mismatches.push(`${asset.id}: missing`);
        continue;
      }
      const bytes = fs.readFileSync(path);
      if (hash(bytes) !== asset.sha256) mismatches.push(`${asset.id}: sha256`);
      if (asset.kind === "tile" || asset.kind === "tilesheet" || asset.kind === "ui") {
        const dimensions = pngDimensions(bytes);
        if (dimensions.width !== asset.width || dimensions.height !== asset.height) mismatches.push(`${asset.id}: dimensions`);
      }
      if ("atlas" in asset && asset.atlas) {
        const sheet = assetsByPath.get(asset.atlas.sheet);
        const { x, y, w, h } = asset.atlas;
        if (!sheet || sheet.kind !== "tilesheet" || x + w > sheet.width || y + h > sheet.height
          || w !== asset.width || h !== asset.height) mismatches.push(`${asset.id}: atlas`);
      }
    }
    expect(mismatches).toEqual([]);
    expect(mediaIndex.assets.filter((asset) => "atlas" in asset && asset.atlas)).toHaveLength(1992);
    expect(mediaIndex.assets.filter((asset) => asset.kind === "tile" && "atlas" in asset && asset.atlas)).toHaveLength(1992);
  }, 30_000);

  it("不包含 zip、Preview/Sample、packed tilesheet 或 SVG，辅助文件受控", () => {
    const indexed = new Set(mediaIndex.assets.map((asset) => asset.path));
    const files = walk(join(repositoryRoot, "assets/kenney"));
    const unexpected: string[] = [];
    let licenses = 0;
    let atlases = 0;
    for (const path of files) {
      if (indexed.has(`assets/kenney/${path}`)) continue;
      if (path.endsWith("/license.txt")) licenses += 1;
      else if (/^[a-z0-9-]+\/atlas\/[a-z0-9-]+\.json$/.test(path)) atlases += 1;
      else unexpected.push(path);
      expect(path).not.toMatch(/(^|\/)(preview|sample)[^/]*$/i);
      expect(path).not.toMatch(/tilemap_packed|\.zip$|\.svg$/i);
    }
    expect(unexpected).toEqual([]);
    expect(licenses).toBe(17);
    expect(atlases).toBe(19);
    expect(files.length + 1).toBe(3999);

    const byId = new Map(mediaIndex.assets.map((asset) => [asset.id, asset]));
    const byPath = new Map(mediaIndex.assets.map((asset) => [asset.path, asset]));
    for (const path of files.filter((file) => /\/atlas\/[a-z0-9-]+\.json$/.test(file))) {
      const atlas = JSON.parse(fs.readFileSync(join(repositoryRoot, "assets/kenney", path), "utf8")) as AtlasManifest;
      expect(atlas.version).toBe(1);
      expect(byPath.get(atlas.sheet)?.kind).toBe("tilesheet");
      expect(atlas.frames.length).toBe(atlas.columns * atlas.rows);
      for (const frame of atlas.frames) {
        const asset = byId.get(frame.id) as MediaAsset | undefined;
        expect(asset?.path).toBe(frame.path);
        expect(asset && "atlas" in asset ? asset.atlas : undefined).toEqual({ sheet: atlas.sheet, x: frame.x, y: frame.y, w: frame.w, h: frame.h });
      }
    }
  }, 30_000);
});

describe("Kenney 导入幂等性", () => {
  it("fixture 重跑结果一致，dry-run 不写入且能识别文件漂移", () => {
    const root = fs.mkdtempSync("/tmp/opencode/cq-kenney-test-");
    try {
      const source = createSourceFixture(root);
      const output = join(root, "output");
      const first = runImport(source, output);
      expect(first.status).toBe(0);
      expect(first.json.packs).toBe(17);
      expect(first.json.generatedSlices).toBe(15);
      expect(first.json.indexedSlices).toBe(16);
      const before = snapshot(output, true);
      const rawBefore = snapshot(output, false);

      const dry = runImport(source, output, true);
      expect(dry.status).toBe(0);
      expect(dry.json).toMatchObject({ ok: true, unchanged: true, missing: [], changed: [], unexpected: [] });
      expect(snapshot(output, false)).toEqual(rawBefore);

      const drifted = "assets/kenney/tiny-town/tiles/tile-0000.png";
      fs.writeFileSync(join(output, drifted), new Uint8Array([1, 2, 3]));
      const drift = runImport(source, output, true);
      expect(drift.status).toBe(1);
      expect(drift.json).toMatchObject({ ok: false, unchanged: false });
      expect(drift.json.changed).toContain(drifted);

      const second = runImport(source, output);
      expect(second.status).toBe(0);
      expect(snapshot(output, true)).toEqual(before);
      const repaired = runImport(source, output, true);
      expect(repaired.status).toBe(0);
      expect(repaired.json.unchanged).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
