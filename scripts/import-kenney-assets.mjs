#!/usr/bin/env node
/**
 * Import the reviewed Kenney CC0 packs into assets/kenney and build media-index.json.
 *
 * The ZIP reader, PNG decoder and lossless tile slicer use Node built-ins only.
 * Existing PNG/OGG/TTF files are copied byte-for-byte. ImageMagick and FFmpeg are
 * probed with `command -v` only when a future source needs format conversion.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateRawSync, inflateSync } from "node:zlib";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_SOURCE = process.env.KENNEY_SOURCE_DIR ?? resolve(REPO_ROOT, "../kenney");
const DEFAULT_OUTPUT = REPO_ROOT;
const LICENSE = "CC0-1.0";
const SOURCE = "kenney.nl";
const KINDS = new Set(["tile", "tilesheet", "ui", "audio", "font"]);
const IMAGE_KINDS = new Set(["tile", "tilesheet", "ui"]);
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 256 * 1024 * 1024;

const PACKS = [
  { slug: "casino-audio", name: "Casino Audio", mode: "audio", tags: ["casino", "sfx"] },
  { slug: "digital-audio", name: "Digital Audio", mode: "audio", tags: ["digital", "sfx"] },
  { slug: "impact-sounds", name: "Impact Sounds", mode: "audio", tags: ["impact", "sfx"] },
  { slug: "interface-sounds", name: "Interface Sounds", mode: "audio", tags: ["interface", "sfx"] },
  { slug: "minimap-pack", name: "Minimap Pack", mode: "minimap", tags: ["map", "terrain"] },
  { slug: "music-jingles", name: "Music Jingles", mode: "audio", tags: ["music", "jingles"] },
  { slug: "pixel-platformer-blocks", name: "Pixel Platformer Blocks", mode: "platformer-blocks", tags: ["platformer", "blocks", "terrain"] },
  { slug: "roguelike-indoors", name: "Roguelike Indoors", mode: "roguelike-sheet", tags: ["roguelike", "indoors", "terrain"] },
  { slug: "rpg-audio", name: "RPG Audio", mode: "audio", tags: ["rpg", "audio"] },
  { slug: "tiny-city", name: "Tiny City", mode: "tiny", tags: ["city", "terrain"] },
  { slug: "tiny-factory", name: "Tiny Factory", mode: "tiny", tags: ["factory", "terrain"] },
  { slug: "tiny-farm", name: "Tiny Farm", mode: "tiny", tags: ["farm", "terrain"] },
  { slug: "tiny-town", name: "Tiny Town", mode: "tiny", tags: ["town", "terrain"] },
  { slug: "toon-characters", name: "Toon Characters", mode: "toon-characters", tags: ["character", "toon", "sprite"] },
  { slug: "ui-audio", name: "UI Audio", mode: "audio", tags: ["interface", "sfx"] },
  { slug: "ui-pack-pixel-adventure", name: "UI Pack: Pixel Adventure", mode: "ui-pixel", tags: ["pixel", "ui"] },
  { slug: "ui-pack-space-expansion", name: "UI Pack: Space Expansion", mode: "ui-space", tags: ["sci-fi", "ui"] },
].map((pack) => ({
  ...pack,
  id: `kenney-${pack.slug}`,
  zip: `kenney_${pack.slug}.zip`,
  homepage: `https://kenney.nl/assets/${pack.slug}`,
}));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let value = 0; value < 256; value += 1) {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    table[value] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function normalizeName(value) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "asset";
}

function sourceKey(path) {
  return path.split("/").map((part) => part.toLowerCase()).join("/");
}

function safeArchivePath(name) {
  if (!name || name.includes("\0") || name.includes("\\")) throw new Error(`不安全的 ZIP 路径: ${JSON.stringify(name)}`);
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) throw new Error(`ZIP 路径不能为绝对路径: ${name}`);
  const parts = name.split("/");
  if (parts.some((part) => part === ".." || part === "." || part === "")) {
    if (name.endsWith("/") && parts.slice(0, -1).every((part) => part && part !== "." && part !== "..")) return null;
    throw new Error(`ZIP 路径包含空段或上级目录: ${name}`);
  }
  return name;
}

/** Minimal ZIP32 reader: stored/deflated entries, UTF-8/ASCII names, CRC verification. */
function readZip(bytes) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("不是有效的 ZIP 文件");
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 22 - 0xffff); offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP 缺少 EOCD");
  const entryCount = bytes.readUInt16LE(eocd + 10);
  const centralSize = bytes.readUInt32LE(eocd + 12);
  const centralOffset = bytes.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error("暂不支持 ZIP64");
  }
  if (centralOffset + centralSize > eocd) throw new Error("ZIP central directory 越界");

  const entries = [];
  const names = new Set();
  let cursor = centralOffset;
  let total = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`ZIP central directory 第 ${index + 1} 项无效`);
    }
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const expectedCrc = bytes.readUInt32LE(cursor + 16);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const externalAttributes = bytes.readUInt32LE(cursor + 38);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    const next = nameEnd + extraLength + commentLength;
    if (next > bytes.length) throw new Error("ZIP 文件名或注释越界");
    if (flags & 1) throw new Error("不支持加密 ZIP 条目");
    if ((externalAttributes >>> 16) & 0o170000 === 0o120000) throw new Error("不支持 ZIP 符号链接");
    const rawName = bytes.subarray(nameStart, nameEnd);
    if (!(flags & 0x800) && rawName.some((byte) => byte > 0x7f)) {
      throw new Error(`ZIP 非 UTF-8 文件名暂不支持: ${rawName.toString("hex")}`);
    }
    const name = safeArchivePath(rawName.toString("utf8"));
    cursor = next;
    if (name === null) continue;
    if (names.has(name)) throw new Error(`ZIP 含重复路径: ${name}`);
    names.add(name);
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) throw new Error(`ZIP 条目过大: ${name}`);
    total += uncompressedSize;
    if (total > MAX_ZIP_TOTAL_BYTES) throw new Error("ZIP 解压总大小超过 256 MiB 上限");
    if (method !== 0 && method !== 8) throw new Error(`不支持的 ZIP 压缩方法 ${method}: ${name}`);
    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`ZIP local header 无效: ${name}`);
    }
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) throw new Error(`ZIP 条目数据越界: ${name}`);
    const compressed = bytes.subarray(dataStart, dataEnd);
    const data = method === 0
      ? Buffer.from(compressed)
      : inflateRawSync(compressed, { maxOutputLength: uncompressedSize });
    if (data.length !== uncompressedSize) throw new Error(`ZIP 解压尺寸不匹配: ${name}`);
    if (crc32(data) !== expectedCrc) throw new Error(`ZIP CRC 校验失败: ${name}`);
    entries.push({ name, data });
  }
  if (cursor !== centralOffset + centralSize) throw new Error("ZIP central directory 尺寸不匹配");
  return entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function pngChunk(type, data) {
  const output = Buffer.alloc(data.length + 12);
  output.writeUInt32BE(data.length, 0);
  output.write(type, 4, 4, "ascii");
  data.copy(output, 8);
  output.writeUInt32BE(crc32(output.subarray(4, 8 + data.length)), 8 + data.length);
  return output;
}

function encodePng(width, height, rgba) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error("PNG 尺寸无效");
  if (rgba.length !== width * height * 4) throw new Error("PNG RGBA 数据尺寸不匹配");
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const target = row * (stride + 1);
    raw[target] = 0;
    rgba.copy(raw, target + 1, row * stride, (row + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngHeader(bytes) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature) || bytes.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("不是有效的 PNG 文件");
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height) throw new Error("PNG 尺寸不能为零");
  return { width, height };
}

function paeth(left, up, upperLeft) {
  const estimate = left + up - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= upDistance && leftDistance <= upperLeftDistance) return left;
  return upDistance <= upperLeftDistance ? up : upperLeft;
}

/** Decode non-interlaced PNG to RGBA8, including 1/2/4/8/16-bit and tRNS. */
function decodePng(bytes) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature)) throw new Error("不是有效的 PNG 文件");
  let cursor = 8;
  let header;
  let palette;
  let transparency;
  const idat = [];
  while (cursor < bytes.length) {
    if (cursor + 12 > bytes.length) throw new Error("PNG chunk 越界");
    const length = bytes.readUInt32BE(cursor);
    const type = bytes.toString("ascii", cursor + 4, cursor + 8);
    const end = cursor + 12 + length;
    if (end > bytes.length) throw new Error(`PNG ${type} chunk 越界`);
    const data = bytes.subarray(cursor + 8, cursor + 8 + length);
    if (crc32(bytes.subarray(cursor + 4, cursor + 8 + length)) !== bytes.readUInt32BE(cursor + 8 + length)) {
      throw new Error(`PNG ${type} CRC 校验失败`);
    }
    if (type === "IHDR") {
      if (header || length !== 13) throw new Error("PNG IHDR 无效");
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        depth: data[8],
        color: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      transparency = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      cursor = end;
      break;
    }
    cursor = end;
  }
  if (!header) throw new Error("PNG 缺少 IHDR");
  const { width, height, depth, color, compression, filter, interlace } = header;
  if (!width || !height || compression !== 0 || filter !== 0 || interlace !== 0) throw new Error("仅支持非隔行标准 PNG");
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[color];
  const allowedDepths = ({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] })[color];
  if (!channels || !allowedDepths?.includes(depth)) throw new Error(`不支持的 PNG 颜色类型/位深: ${color}/${depth}`);
  if (color === 3 && (!palette || palette.length === 0 || palette.length % 3 !== 0 || palette.length > 768)) {
    throw new Error("PNG 索引色缺少有效 PLTE");
  }
  const rowBytes = Math.ceil((width * channels * depth) / 8);
  const packed = inflateSync(Buffer.concat(idat));
  if (packed.length !== (rowBytes + 1) * height) throw new Error("PNG 解压数据尺寸不匹配");
  const bytesPerPixel = Math.max(1, Math.ceil((channels * depth) / 8));
  const rows = [];
  let previous = Buffer.alloc(rowBytes);
  let input = 0;
  for (let rowIndex = 0; rowIndex < height; rowIndex += 1) {
    const filterType = packed[input++];
    if (filterType > 4) throw new Error(`不支持的 PNG 行滤波器 ${filterType}`);
    const row = Buffer.from(packed.subarray(input, input + rowBytes));
    input += rowBytes;
    for (let index = 0; index < rowBytes; index += 1) {
      const left = index >= bytesPerPixel ? row[index - bytesPerPixel] : 0;
      const up = previous[index];
      const upperLeft = index >= bytesPerPixel ? previous[index - bytesPerPixel] : 0;
      if (filterType === 1) row[index] = (row[index] + left) & 0xff;
      else if (filterType === 2) row[index] = (row[index] + up) & 0xff;
      else if (filterType === 3) row[index] = (row[index] + Math.floor((left + up) / 2)) & 0xff;
      else if (filterType === 4) row[index] = (row[index] + paeth(left, up, upperLeft)) & 0xff;
    }
    rows.push(row);
    previous = row;
  }

  const sample = (row, index) => {
    if (depth === 8) return row[index];
    if (depth === 16) return row.readUInt16BE(index * 2);
    const offset = index * depth;
    const shift = 8 - depth - (offset % 8);
    return (row[Math.floor(offset / 8)] >> shift) & ((1 << depth) - 1);
  };
  const scale = (value) => {
    if (depth === 16) return value >>> 8;
    if (depth === 8) return value;
    return value * 255 / ((1 << depth) - 1);
  };
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = rows[y];
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 4;
      const first = x * channels;
      let red;
      let green;
      let blue;
      let alpha = 255;
      if (color === 0) {
        const gray = sample(row, first);
        red = green = blue = scale(gray);
        if (transparency && transparency.length >= 2 && gray === transparency.readUInt16BE(0)) alpha = 0;
      } else if (color === 2) {
        red = scale(sample(row, first));
        green = scale(sample(row, first + 1));
        blue = scale(sample(row, first + 2));
        if (transparency && transparency.length >= 6
          && sample(row, first) === transparency.readUInt16BE(0)
          && sample(row, first + 1) === transparency.readUInt16BE(2)
          && sample(row, first + 2) === transparency.readUInt16BE(4)) alpha = 0;
      } else if (color === 3) {
        const index = sample(row, first);
        if (index * 3 + 2 >= palette.length) throw new Error("PNG 色板索引越界");
        red = palette[index * 3];
        green = palette[index * 3 + 1];
        blue = palette[index * 3 + 2];
        if (transparency && index < transparency.length) alpha = transparency[index];
      } else if (color === 4) {
        red = green = blue = scale(sample(row, first));
        alpha = scale(sample(row, first + 1));
      } else {
        red = scale(sample(row, first));
        green = scale(sample(row, first + 1));
        blue = scale(sample(row, first + 2));
        alpha = scale(sample(row, first + 3));
      }
      rgba[target] = red;
      rgba[target + 1] = green;
      rgba[target + 2] = blue;
      rgba[target + 3] = alpha;
    }
  }
  return { width, height, rgba };
}

function slicePng(image, x, y, width, height) {
  if (x < 0 || y < 0 || x + width > image.width || y + height > image.height) throw new Error("PNG 切片越界");
  const rgba = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    image.rgba.copy(
      rgba,
      row * width * 4,
      ((y + row) * image.width + x) * 4,
      ((y + row) * image.width + x + width) * 4,
    );
  }
  return encodePng(width, height, rgba);
}

function parseTilesheet(text) {
  const pair = (label) => {
    const match = text.match(new RegExp(`${label}[^\\n]*?(\\d+)\\s*px\\s*[×x]\\s*(\\d+)\\s*px`, "i"));
    if (!match) throw new Error(`Tilesheet.txt 缺少 ${label}`);
    return { width: Number(match[1]), height: Number(match[2]) };
  };
  const count = (label) => {
    const match = text.match(new RegExp(`${label}[^\\n]*?(\\d+)`, "i"));
    if (!match) throw new Error(`Tilesheet.txt 缺少 ${label}`);
    return Number(match[1]);
  };
  const tile = pair("Tile size");
  const spacing = pair("Space between tiles");
  const columns = count("Total tiles \\(horizontal\\)");
  const rows = count("Total tiles \\(vertical\\)");
  const total = count("Total tiles in sheet");
  if (![tile.width, tile.height, spacing.width, spacing.height, columns, rows, total].every((value) => Number.isInteger(value) && value >= 0)) {
    throw new Error("Tilesheet.txt 含无效数值");
  }
  if (!tile.width || !tile.height || !columns || !rows || columns * rows !== total) throw new Error("Tilesheet.txt 网格尺寸无效");
  return { tileWidth: tile.width, tileHeight: tile.height, spacingX: spacing.width, spacingY: spacing.height, columns, rows, total };
}

function sheetPosition(spec, index) {
  const column = index % spec.columns;
  const row = Math.floor(index / spec.columns);
  return {
    x: column * (spec.tileWidth + spec.spacingX),
    y: row * (spec.tileHeight + spec.spacingY),
    w: spec.tileWidth,
    h: spec.tileHeight,
  };
}

function expectedSheetSize(spec) {
  return {
    width: spec.columns * spec.tileWidth + (spec.columns - 1) * spec.spacingX,
    height: spec.rows * spec.tileHeight + (spec.rows - 1) * spec.spacingY,
  };
}

function entryMap(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = sourceKey(entry.name);
    if (map.has(key)) throw new Error(`ZIP 含大小写重复路径: ${entry.name}`);
    map.set(key, entry);
  }
  return map;
}

function requireEntry(map, path) {
  const entry = map.get(sourceKey(path));
  if (!entry) throw new Error(`ZIP 缺少必需文件: ${path}`);
  return entry;
}

function findExecutable(command) {
  const probe = spawnSync("sh", ["-c", 'command -v "$1"', "kenney-import", command], { encoding: "utf8" });
  return probe.status === 0 && probe.stdout.trim() ? probe.stdout.trim().split("\n").at(-1) : null;
}

function runTool(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} 执行失败: ${result.stderr?.trim() || result.error?.message || result.status}`);
}

function temporaryRoot() {
  const base = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();
  return mkdtempSync(join(base, "cq-kenney-import-"));
}

function convertImage(entry, extension, context) {
  if (extension === ".png") return { bytes: entry.data, mime: "image/png", ...pngHeader(entry.data) };
  const convert = findExecutable("convert");
  if (!convert) throw new Error(`非 PNG 图片需要 ImageMagick convert: ${entry.name}`);
  const input = join(context.temp, `input-${context.sequence++}${extension}`);
  const output = join(context.temp, `output-${context.sequence}.png`);
  writeFileSync(input, entry.data);
  runTool(convert, [input, "-strip", "+set", "date:create", "+set", "date:modify", "-define", "png:exclude-chunks=date,time", `PNG32:${output}`]);
  const bytes = readFileSync(output);
  return { bytes, mime: "image/png", ...pngHeader(bytes) };
}

function convertAudio(entry, extension, context, warnings) {
  if (extension === ".ogg" || extension === ".oga") return { bytes: entry.data, mime: "audio/ogg", fallback: false };
  const ffmpeg = findExecutable("ffmpeg");
  if (!ffmpeg) {
    warnings.push(`${entry.name}: ffmpeg 不可用，保留原格式并标记 format-fallback`);
    const mime = extension === ".mp3" ? "audio/mpeg" : "audio/wav";
    return { bytes: entry.data, mime, fallback: true };
  }
  const input = join(context.temp, `input-${context.sequence++}${extension}`);
  const output = join(context.temp, `output-${context.sequence}.ogg`);
  writeFileSync(input, entry.data);
  runTool(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input, "-map_metadata", "-1", "-c:a", "libvorbis", "-q:a", "5", output]);
  const bytes = readFileSync(output);
  return { bytes, mime: "audio/ogg", fallback: false };
}

function addFile(files, path, bytes) {
  if (files.has(path)) throw new Error(`输出路径重复: ${path}`);
  files.set(path, bytes);
}

function addAsset(context, pack, { name, kind, category, bytes, mime, width, height, tags = [], atlas }) {
  const extension = ({ "image/png": ".png", "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/wav": ".wav", "font/ttf": ".ttf" })[mime];
  if (!extension) throw new Error(`不支持的 MIME: ${mime}`);
  const safeName = normalizeName(name);
  const path = `assets/kenney/${pack.slug}/${category}/${safeName}${extension}`;
  const id = `kenney/${pack.slug}/${safeName}`;
  if (context.ids.has(id)) throw new Error(`media-id 重复: ${id}`);
  if (context.paths.has(path)) throw new Error(`媒体路径重复: ${path}`);
  const asset = {
    id,
    kind,
    path,
    mime,
    ...(IMAGE_KINDS.has(kind) ? { width, height } : {}),
    sha256: sha256(bytes),
    pack: pack.id,
    license: LICENSE,
    tags: [...new Set([...pack.tags, kind, ...tags])].sort(),
    ...(atlas ? { atlas } : {}),
  };
  context.ids.add(id);
  context.paths.add(path);
  context.assets.push(asset);
  addFile(context.files, path, bytes);
  return asset;
}

function addAtlas(context, pack, name, sheetPath, spec, frames) {
  const path = `assets/kenney/${pack.slug}/atlas/${normalizeName(name)}.json`;
  const manifest = {
    version: 1,
    pack: pack.id,
    sheet: sheetPath,
    tileWidth: spec.tileWidth,
    tileHeight: spec.tileHeight,
    spacingX: spec.spacingX,
    spacingY: spec.spacingY,
    columns: spec.columns,
    rows: spec.rows,
    frames,
  };
  addFile(context.files, path, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
}

function verifySourceTile(entry, expected, label) {
  if (!entry) return;
  const actual = decodePng(entry.data);
  let matches = actual.width === expected.width && actual.height === expected.height && actual.rgba.length === expected.rgba.length;
  // Fully transparent pixels may carry different hidden RGB values in the source
  // Tiles/ export; alpha and every visible pixel must still match exactly.
  for (let index = 0; matches && index < actual.rgba.length; index += 4) {
    matches = actual.rgba[index + 3] === expected.rgba[index + 3]
      && (actual.rgba[index + 3] === 0 || actual.rgba[index] === expected.rgba[index]
        && actual.rgba[index + 1] === expected.rgba[index + 1]
        && actual.rgba[index + 2] === expected.rgba[index + 2]);
  }
  if (!matches) throw new Error(`源瓦片与 tilesheet 切片不一致: ${label}`);
}

function importTiny(context, pack, map) {
  const sheetEntry = requireEntry(map, "Tilemap/tilemap.png");
  const spec = parseTilesheet(requireEntry(map, "Tilesheet.txt").data.toString("utf8"));
  const image = decodePng(sheetEntry.data);
  const expectedSize = expectedSheetSize(spec);
  if (image.width !== expectedSize.width || image.height !== expectedSize.height) {
    throw new Error(`${pack.slug} tilemap 尺寸 ${image.width}x${image.height} != ${expectedSize.width}x${expectedSize.height}`);
  }
  const sheetPath = `assets/kenney/${pack.slug}/tilesheets/tilemap.png`;
  addAsset(context, pack, {
    name: "tilemap", kind: "tilesheet", category: "tilesheets", bytes: sheetEntry.data,
    mime: "image/png", width: image.width, height: image.height,
  });
  const frames = [];
  const sourceTiles = [...map.values()].filter((entry) => /^tiles\/tile_\d+\.png$/i.test(entry.name));
  if (sourceTiles.length !== spec.total) throw new Error(`${pack.slug} 源瓦片数 ${sourceTiles.length} != ${spec.total}`);
  for (let index = 0; index < spec.total; index += 1) {
    const number = String(index).padStart(4, "0");
    const atlas = sheetPosition(spec, index);
    const sliced = slicePng(image, atlas.x, atlas.y, atlas.w, atlas.h);
    verifySourceTile(map.get(`tiles/tile_${number}.png`), decodePng(sliced), `${pack.slug}/tile_${number}.png`);
    const name = `tile-${number}`;
    const asset = addAsset(context, pack, {
      name, kind: "tile", category: "tiles", bytes: sliced,
      mime: "image/png", width: atlas.w, height: atlas.h, atlas: { sheet: sheetPath, ...atlas },
    });
    frames.push({ id: asset.id, path: asset.path, ...atlas });
    context.generatedSlices += 1;
    context.verifiedFrames += 1;
  }
  addAtlas(context, pack, "tilemap", sheetPath, spec, frames);
}

function importMinimap(context, pack, map) {
  const spec = parseTilesheet(requireEntry(map, "Tilesheet.txt").data.toString("utf8"));
  for (const style of ["A", "B", "C", "D", "E", "F"]) {
    const sourceFolder = `Style ${style}`;
    const prefix = `style-${style.toLowerCase()}`;
    const sheetEntry = requireEntry(map, `Tilemap/${sourceFolder}/tilemap.png`);
    const image = decodePng(sheetEntry.data);
    const expectedSize = expectedSheetSize(spec);
    if (image.width !== expectedSize.width || image.height !== expectedSize.height) {
      throw new Error(`${pack.slug} ${sourceFolder} tilemap 尺寸不符`);
    }
    const sheetPath = `assets/kenney/${pack.slug}/tilesheets/${prefix}-tilemap.png`;
    addAsset(context, pack, {
      name: `${prefix}-tilemap`, kind: "tilesheet", category: "tilesheets", bytes: sheetEntry.data,
      mime: "image/png", width: image.width, height: image.height, tags: [prefix],
    });
    const frames = [];
    const sourceTiles = [...map.values()].filter((entry) => new RegExp(`^tiles/${sourceFolder}/tile_\\d+\\.png$`, "i").test(entry.name));
    if (sourceTiles.length !== spec.total) throw new Error(`${pack.slug} ${sourceFolder} 源瓦片数不符`);
    for (let index = 0; index < spec.total; index += 1) {
      const number = String(index).padStart(4, "0");
      const atlas = sheetPosition(spec, index);
      const sliced = slicePng(image, atlas.x, atlas.y, atlas.w, atlas.h);
      verifySourceTile(map.get(`tiles/${sourceFolder}/tile_${number}.png`), decodePng(sliced), `${pack.slug}/${sourceFolder}/tile_${number}.png`);
      const name = `${prefix}-tile-${number}`;
      const asset = addAsset(context, pack, {
        name, kind: "tile", category: "tiles", bytes: sliced,
        mime: "image/png", width: atlas.w, height: atlas.h, tags: [prefix], atlas: { sheet: sheetPath, ...atlas },
      });
      frames.push({ id: asset.id, path: asset.path, ...atlas });
      context.generatedSlices += 1;
      context.verifiedFrames += 1;
    }
    addAtlas(context, pack, `${prefix}-tilemap`, sheetPath, spec, frames);
  }
}

function importPlatformerBlocks(context, pack, map) {
  const spec = parseTilesheet(requireEntry(map, "Tilesheet.txt").data.toString("utf8"));
  for (const style of ["Marble", "Rock", "Sand", "Stone"]) {
    const prefix = `style-${normalizeName(style)}`;
    const sheetEntry = requireEntry(map, `Tilemap/${style.toLowerCase()}.png`);
    const image = decodePng(sheetEntry.data);
    const expectedSize = expectedSheetSize(spec);
    if (image.width !== expectedSize.width || image.height !== expectedSize.height) {
      throw new Error(`${pack.slug} ${style} tilemap 尺寸不符`);
    }
    const sheetPath = `assets/kenney/${pack.slug}/tilesheets/${prefix}-tilemap.png`;
    addAsset(context, pack, {
      name: `${prefix}-tilemap`, kind: "tilesheet", category: "tilesheets", bytes: sheetEntry.data,
      mime: "image/png", width: image.width, height: image.height, tags: [prefix],
    });
    const frames = [];
    const sourceTiles = [...map.values()].filter((entry) => new RegExp(`^tiles/${style}/tile_\\d+\\.png$`, "i").test(entry.name));
    if (sourceTiles.length !== spec.total) throw new Error(`${pack.slug} ${style} 源瓦片数不符`);
    for (let index = 0; index < spec.total; index += 1) {
      const number = String(index).padStart(4, "0");
      const atlas = sheetPosition(spec, index);
      const sliced = slicePng(image, atlas.x, atlas.y, atlas.w, atlas.h);
      verifySourceTile(map.get(`tiles/${style}/tile_${number}.png`), decodePng(sliced), `${pack.slug}/${style}/tile_${number}.png`);
      const name = `${prefix}-tile-${number}`;
      const asset = addAsset(context, pack, {
        name, kind: "tile", category: "tiles", bytes: sliced,
        mime: "image/png", width: atlas.w, height: atlas.h, tags: [prefix], atlas: { sheet: sheetPath, ...atlas },
      });
      frames.push({ id: asset.id, path: asset.path, ...atlas });
      context.generatedSlices += 1;
      context.verifiedFrames += 1;
    }
    addAtlas(context, pack, `${prefix}-tilemap`, sheetPath, spec, frames);
  }
}

function parseTilesheetInfo(text) {
  const tile = text.match(/tile size\s*[:•]?\s*(\d+)\s*x\s*(\d+)/i);
  const margin = text.match(/margin\s*[:•]?\s*(\d+)/i);
  if (!tile || !margin) throw new Error("tilesheetInfo.txt 缺少 TILE SIZE/MARGIN");
  return { tileWidth: Number(tile[1]), tileHeight: Number(tile[2]), spacingX: Number(margin[1]), spacingY: Number(margin[1]) };
}

function importRoguelikeSheet(context, pack, map) {
  const info = parseTilesheetInfo(requireEntry(map, "Tilesheets/tilesheetInfo.txt").data.toString("utf8"));
  const sheetEntry = requireEntry(map, "Tilesheets/roguelikeIndoor_transparent.png");
  const image = decodePng(sheetEntry.data);
  const columns = Math.floor((image.width + info.spacingX) / (info.tileWidth + info.spacingX));
  const rows = Math.floor((image.height + info.spacingY) / (info.tileHeight + info.spacingY));
  const spec = { ...info, columns, rows, total: columns * rows };
  const expectedSize = expectedSheetSize(spec);
  if (image.width !== expectedSize.width || image.height !== expectedSize.height) {
    throw new Error(`${pack.slug} tilesheet 尺寸 ${image.width}x${image.height} != ${expectedSize.width}x${expectedSize.height}`);
  }
  const sheetPath = `assets/kenney/${pack.slug}/tilesheets/roguelike-indoor-tilemap.png`;
  addAsset(context, pack, {
    name: "roguelike-indoor-tilemap", kind: "tilesheet", category: "tilesheets", bytes: sheetEntry.data,
    mime: "image/png", width: image.width, height: image.height,
  });
  const frames = [];
  for (let index = 0; index < spec.total; index += 1) {
    const number = String(index).padStart(4, "0");
    const atlas = sheetPosition(spec, index);
    const sliced = slicePng(image, atlas.x, atlas.y, atlas.w, atlas.h);
    const name = `tile-${number}`;
    const asset = addAsset(context, pack, {
      name, kind: "tile", category: "tiles", bytes: sliced,
      mime: "image/png", width: atlas.w, height: atlas.h, atlas: { sheet: sheetPath, ...atlas },
    });
    frames.push({ id: asset.id, path: asset.path, ...atlas });
    context.generatedSlices += 1;
  }
  addAtlas(context, pack, "roguelike-indoor-tilemap", sheetPath, spec, frames);
}

function importToonCharacters(context, pack, map) {
  for (const entry of map.values()) {
    const extension = extname(entry.name).toLowerCase();
    if (/^(preview|sample)\.png$/i.test(entry.name)) continue;
    if (extension === ".xml" || extension === ".svg" || extension === ".url" || extension === ".txt") continue;
    if (extension !== ".png") {
      if (extension) throw new Error(`${pack.slug} 未知文件类型: ${entry.name}`);
      continue;
    }
    const parts = entry.name.split("/");
    let name;
    let tags;
    if (parts.length >= 4 && parts[1].toLowerCase() === "png") {
      // {Character}/PNG/{Category}/*.png -> {character}-{category}-{name}
      const character = normalizeName(parts[0]);
      const category = normalizeName(parts[2]);
      const file = normalizeName(parts.slice(3).join("-").replace(/\.png$/i, ""));
      name = `${character}-${category}-${file}`;
      tags = [character, category];
    } else if (parts.length === 3 && parts[1].toLowerCase() === "tilesheet") {
      // {Character}/Tilesheet/*.png -> {character}-tilesheet-{name}
      const character = normalizeName(parts[0]);
      const file = normalizeName(parts[2].replace(/\.png$/i, ""));
      name = `${character}-tilesheet-${file}`;
      tags = [character, "tilesheet"];
    } else {
      throw new Error(`${pack.slug} 未知 PNG 布局: ${entry.name}`);
    }
    const image = convertImage(entry, extension, context);
    addAsset(context, pack, {
      name, kind: "ui", category: "ui", bytes: image.bytes, mime: image.mime,
      width: image.width, height: image.height, tags,
    });
  }
}

function importUiPixel(context, pack, map) {
  const consumed = new Set();
  const sheets = [...map.values()].filter((entry) => /^tilesheets\/(large tiles|small tiles)\/[^/]+\/tilemap\.png$/i.test(entry.name));
  if (!sheets.length) throw new Error(`${pack.slug} 未找到 UI tilesheets`);
  for (const sheetEntry of sheets) {
    const parts = sheetEntry.name.split("/");
    const sizeFolder = parts[1];
    const outlineFolder = parts[2];
    const spec = parseTilesheet(requireEntry(map, `Tilesheets/${sizeFolder}/Tilesheet.txt`).data.toString("utf8"));
    const image = decodePng(sheetEntry.data);
    const expectedSize = expectedSheetSize(spec);
    if (image.width !== expectedSize.width || image.height !== expectedSize.height) throw new Error(`${pack.slug} ${sheetEntry.name} 尺寸不符`);
    const base = `${normalizeName(sizeFolder)}-${normalizeName(outlineFolder)}`;
    const tags = [normalizeName(sizeFolder), normalizeName(outlineFolder)];
    const sheetPath = `assets/kenney/${pack.slug}/tilesheets/${base}-tilemap.png`;
    addAsset(context, pack, {
      name: `${base}-tilemap`, kind: "tilesheet", category: "tilesheets", bytes: sheetEntry.data,
      mime: "image/png", width: image.width, height: image.height, tags,
    });
    const frames = [];
    for (let index = 0; index < spec.total; index += 1) {
      const number = String(index).padStart(4, "0");
      const sourcePath = `Tiles/${sizeFolder}/${outlineFolder}/tile_${number}.png`;
      const source = requireEntry(map, sourcePath);
      consumed.add(sourceKey(source.name));
      const atlas = sheetPosition(spec, index);
      const info = pngHeader(source.data);
      if (info.width !== atlas.w || info.height !== atlas.h) throw new Error(`${pack.slug} ${sourcePath} 尺寸不符`);
      verifySourceTile(source, decodePng(slicePng(image, atlas.x, atlas.y, atlas.w, atlas.h)), `${pack.slug}/${sourcePath}`);
      const name = `${base}-tile-${number}`;
      // Tiles/ PNGs are square, grid-aligned and sliceable: index them as tiles,
      // even though the pack is a UI pack. The pack tags keep the `ui` label.
      const asset = addAsset(context, pack, {
        name, kind: "tile", category: "ui", bytes: source.data,
        mime: "image/png", width: info.width, height: info.height, tags,
        atlas: { sheet: sheetPath, ...atlas },
      });
      frames.push({ id: asset.id, path: asset.path, ...atlas });
      context.verifiedFrames += 1;
    }
    addAtlas(context, pack, `${base}-tilemap`, sheetPath, spec, frames);
  }
  for (const entry of map.values()) {
    if (/^tiles\/.*\.png$/i.test(entry.name) && !consumed.has(sourceKey(entry.name))) {
      throw new Error(`${pack.slug} 存在未映射 UI 瓦片: ${entry.name}`);
    }
  }
}

function importUiSpace(context, pack, map) {
  const rasterNames = new Set();
  for (const entry of map.values()) {
    const extension = extname(entry.name).toLowerCase();
    if (extension !== ".png") continue;
    if (/^(preview|sample)\.png$/i.test(entry.name)) continue;
    if (!/^png\/[^/]+\/[^/]+\/[^/]+\.png$/i.test(entry.name)) throw new Error(`${pack.slug} 未知 PNG 布局: ${entry.name}`);
    const parts = entry.name.split("/");
    const name = `${normalizeName(parts[1])}-${normalizeName(parts[2])}-${normalizeName(parts[3].slice(0, -4))}`;
    const image = convertImage(entry, extension, context);
    addAsset(context, pack, {
      name, kind: "ui", category: "ui", bytes: image.bytes, mime: image.mime,
      width: image.width, height: image.height, tags: [normalizeName(parts[1]), normalizeName(parts[2])],
    });
    rasterNames.add(sourceKey(`${parts[1]}/${parts[3].slice(0, -4)}`));
  }
  for (const entry of map.values()) {
    const extension = extname(entry.name).toLowerCase();
    if (extension === ".ttf") {
      if (!/^font\/[^/]+\.ttf$/i.test(entry.name)) throw new Error(`${pack.slug} 未知字体布局: ${entry.name}`);
      const name = `font-${normalizeName(entry.name.slice(5, -4))}`;
      addAsset(context, pack, { name, kind: "font", category: "ui", bytes: entry.data, mime: "font/ttf" });
    } else if (extension === ".svg") {
      const parts = entry.name.split("/");
      const rasterName = parts.length === 3 ? `${parts[1]}/${parts[2].slice(0, -4)}` : "";
      if (!rasterNames.has(sourceKey(rasterName))) throw new Error(`${pack.slug} SVG 缺少对应 PNG: ${entry.name}`);
      context.skippedVectorAliases += 1;
    }
  }
}

function importAudio(context, pack, map) {
  for (const entry of map.values()) {
    const extension = extname(entry.name).toLowerCase();
    if (![".ogg", ".oga", ".mp3", ".wav"].includes(extension)) continue;
    if (/^(preview|sample)\./i.test(entry.name)) {
      context.skippedPreviews += 1;
      continue;
    }
    if (!/^audio\/.+$/i.test(entry.name)) throw new Error(`${pack.slug} 未知音频布局: ${entry.name}`);
    const relativeName = entry.name.slice(6);
    const name = normalizeName(relativeName.slice(0, -extension.length));
    const converted = convertAudio(entry, extension, context, context.warnings);
    const tags = name.split("-").slice(0, 2);
    if (converted.fallback) tags.push("format-fallback");
    addAsset(context, pack, {
      name, kind: "audio", category: "audio", bytes: converted.bytes,
      mime: converted.mime, tags,
    });
    if (converted.fallback) context.formatFallbacks += 1;
    else if (extension !== ".ogg" && extension !== ".oga") context.convertedAudio += 1;
  }
}

function listFiles(root) {
  if (!existsSync(root)) return [];
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`输出目录不是普通目录: ${root}`);
  const output = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) output.push(relative(root, path).split(sep).join("/"));
      else throw new Error(`输出树含非普通文件: ${path}`);
    }
  };
  walk(root);
  return output.sort();
}

function validateResult(context, index) {
  if (index.version !== 1 || !Number.isFinite(Date.parse(index.generatedAt))) throw new Error("索引版本/时间戳无效");
  if (new Set(index.packs.map((pack) => pack.id)).size !== index.packs.length) throw new Error("包 id 重复");
  const packIds = new Set(index.packs.map((pack) => pack.id));
  const paths = new Set();
  const ids = new Set();
  const assetsByPath = new Map();
  for (const asset of index.assets) {
    if (!KINDS.has(asset.kind)) throw new Error(`非法 kind: ${asset.kind}`);
    if (ids.has(asset.id) || paths.has(asset.path)) throw new Error(`索引 id/path 重复: ${asset.id}`);
    if (!packIds.has(asset.pack) || asset.license !== LICENSE) throw new Error(`索引包/许可无效: ${asset.id}`);
    if (!/^[a-z0-9/-]+$/.test(asset.id) || !/^assets\/kenney\/[a-z0-9/-]+\.[a-z0-9]+$/.test(asset.path)) {
      throw new Error(`id/path 必须为小写 ASCII: ${asset.id}`);
    }
    if (asset.path.includes("..") || asset.path.includes("//") || /(^|\/)(preview|sample)[^/]*$/.test(asset.path)) {
      throw new Error(`索引含禁用路径: ${asset.path}`);
    }
    if (!context.files.has(asset.path) || sha256(context.files.get(asset.path)) !== asset.sha256) throw new Error(`索引哈希/文件缺失: ${asset.id}`);
    if (!asset.tags.length || asset.tags.some((tag) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) throw new Error(`索引 tags 无效: ${asset.id}`);
    if (IMAGE_KINDS.has(asset.kind)) {
      if (asset.mime !== "image/png" || !Number.isInteger(asset.width) || !Number.isInteger(asset.height) || asset.width <= 0 || asset.height <= 0) {
        throw new Error(`图片 MIME/尺寸无效: ${asset.id}`);
      }
      const info = pngHeader(context.files.get(asset.path));
      if (info.width !== asset.width || info.height !== asset.height) throw new Error(`图片索引尺寸不符: ${asset.id}`);
    }
    ids.add(asset.id);
    paths.add(asset.path);
    assetsByPath.set(asset.path, asset);
  }
  const slicesBySheet = new Map();
  for (const asset of index.assets) {
    if (!asset.atlas) continue;
    if (asset.kind !== "tile") throw new Error(`带 atlas 的素材必须是可拼图块: ${asset.id}`);
    const sheet = assetsByPath.get(asset.atlas.sheet);
    if (!sheet || sheet.kind !== "tilesheet") throw new Error(`atlas sheet 无效: ${asset.id}`);
    const { x, y, w, h } = asset.atlas;
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w <= 0 || h <= 0
      || x + w > sheet.width || y + h > sheet.height || w !== asset.width || h !== asset.height) {
      throw new Error(`atlas 坐标无效: ${asset.id}`);
    }
    const slices = slicesBySheet.get(sheet.path) ?? [];
    slices.push(asset);
    slicesBySheet.set(sheet.path, slices);
  }
  // A tilesheet without indexed slices makes editors treat the whole sheet as a
  // single tile, so fail the import instead of shipping that broken mapping.
  for (const sheet of index.assets.filter((asset) => asset.kind === "tilesheet")) {
    const slices = slicesBySheet.get(sheet.path) ?? [];
    if (!slices.length) throw new Error(`tilesheet 没有对应切片: ${sheet.id}`);
    const { w, h } = slices[0].atlas;
    if (slices.some((slice) => slice.atlas.w !== w || slice.atlas.h !== h)) {
      throw new Error(`tilesheet 切片尺寸不一致: ${sheet.id}`);
    }
  }
}

function buildImport(sourceDirectory) {
  const source = resolve(sourceDirectory);
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`素材源目录不存在: ${source}`);
  const actualZips = readdirSync(source).filter((name) => name.toLowerCase().endsWith(".zip")).sort();
  const expectedZips = PACKS.map((pack) => pack.zip).sort();
  const unknown = actualZips.filter((name) => !expectedZips.includes(name));
  const missing = expectedZips.filter((name) => !actualZips.includes(name));
  if (unknown.length || missing.length) {
    throw new Error(`ZIP 清单与 PACKS 配置不一致; 未登记=${unknown.join(",") || "无"}; 缺少=${missing.join(",") || "无"}`);
  }

  const context = {
    files: new Map(),
    assets: [],
    ids: new Set(),
    paths: new Set(),
    warnings: [],
    generatedSlices: 0,
    verifiedFrames: 0,
    skippedPreviews: 0,
    skippedVectorAliases: 0,
    convertedAudio: 0,
    formatFallbacks: 0,
    temp: temporaryRoot(),
    sequence: 0,
  };
  const packs = [];
  try {
    for (const pack of PACKS) {
      const archive = readFileSync(join(source, pack.zip));
      const entries = readZip(archive);
      const map = entryMap(entries);
      const licenseEntry = [...map.values()].find((entry) => sourceKey(entry.name) === "license.txt");
      if (!licenseEntry) throw new Error(`${pack.zip} 缺少 License.txt`);
      const licenseText = licenseEntry.data.toString("utf8");
      if (!/creative\s+commons\s+zero|\bCC0\b/i.test(licenseText) || !/kenney/i.test(licenseText)) {
        throw new Error(`${pack.zip} License.txt 未明确标注 Kenney CC0`);
      }
      packs.push({
        id: pack.id,
        name: pack.name,
        license: LICENSE,
        source: SOURCE,
        homepage: pack.homepage,
        zipSha256: sha256(archive),
      });
      addFile(context.files, `assets/kenney/${pack.slug}/license.txt`, licenseEntry.data);
      if (pack.mode === "tiny") importTiny(context, pack, map);
      else if (pack.mode === "minimap") importMinimap(context, pack, map);
      else if (pack.mode === "platformer-blocks") importPlatformerBlocks(context, pack, map);
      else if (pack.mode === "roguelike-sheet") importRoguelikeSheet(context, pack, map);
      else if (pack.mode === "ui-pixel") importUiPixel(context, pack, map);
      else if (pack.mode === "ui-space") importUiSpace(context, pack, map);
      else if (pack.mode === "toon-characters") importToonCharacters(context, pack, map);
      else importAudio(context, pack, map);
    }
    context.assets.sort((left, right) => left.id.localeCompare(right.id, "en"));
    const index = {
      version: 1,
      generatedAt: new Date().toISOString(),
      packs: packs.sort((left, right) => left.id.localeCompare(right.id, "en")),
      assets: context.assets,
    };
    validateResult(context, index);
    const indexBytes = Buffer.from(`${JSON.stringify(index, null, 2)}\n`);
    addFile(context.files, "assets/media-index.json", indexBytes);
    return { ...context, index, indexBytes };
  } finally {
    rmSync(context.temp, { recursive: true, force: true });
  }
}

function normalizeIndexForComparison(value) {
  const { generatedAt: _generatedAt, ...rest } = value;
  return rest;
}

function inspectOutput(outputRoot, built) {
  const output = resolve(outputRoot);
  const expected = new Set(built.files.keys());
  const actual = new Set([
    ...listFiles(join(output, "assets", "kenney")).map((path) => `assets/kenney/${path}`),
    ...(existsSync(join(output, "assets", "media-index.json")) ? ["assets/media-index.json"] : []),
  ]);
  const missing = [...expected].filter((path) => !actual.has(path)).sort();
  const changed = [];
  const unexpected = [...actual].filter((path) => !expected.has(path)).sort();
  for (const path of expected) {
    if (!actual.has(path)) continue;
    if (path === "assets/media-index.json") {
      try {
        const existing = JSON.parse(readFileSync(join(output, path), "utf8"));
        if (JSON.stringify(normalizeIndexForComparison(existing)) !== JSON.stringify(normalizeIndexForComparison(built.index))) changed.push(path);
      } catch {
        changed.push(path);
      }
    } else if (!readFileSync(join(output, path)).equals(built.files.get(path))) changed.push(path);
  }
  return {
    ok: missing.length === 0 && changed.length === 0 && unexpected.length === 0,
    unchanged: missing.length === 0 && changed.length === 0 && unexpected.length === 0,
    missing,
    changed: changed.sort(),
    unexpected,
  };
}

function summarize(built) {
  const bytes = [...built.files.values()].reduce((total, file) => total + file.length, 0);
  return {
    packs: built.index.packs.length,
    assets: built.index.assets.length,
    files: built.files.size,
    bytes,
    generatedSlices: built.generatedSlices,
    indexedSlices: built.index.assets.filter((asset) => asset.kind === "tile" && asset.atlas).length,
    verifiedFrames: built.verifiedFrames,
    skippedPreviews: built.skippedPreviews,
    skippedVectorAliases: built.skippedVectorAliases,
    convertedAudio: built.convertedAudio,
    formatFallbacks: built.formatFallbacks,
  };
}

function applyOutput(outputRoot, built) {
  const output = resolve(outputRoot);
  if (existsSync(output) && (!lstatSync(output).isDirectory() || lstatSync(output).isSymbolicLink())) {
    throw new Error(`输出根目录不是普通目录: ${output}`);
  }
  const before = inspectOutput(output, built);
  mkdirSync(join(output, "assets", "kenney"), { recursive: true });
  for (const path of before.unexpected) {
    if (path !== "assets/media-index.json") rmSync(join(output, path), { force: true });
  }
  let written = 0;
  let unchanged = 0;
  for (const path of [...built.files.keys()].sort()) {
    const target = join(output, path);
    const bytes = built.files.get(path);
    if (existsSync(target) && readFileSync(target).equals(bytes)) {
      unchanged += 1;
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    written += 1;
  }
  const cleanup = (directory) => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) cleanup(path);
    }
    if (readdirSync(directory).length === 0 && directory !== join(output, "assets", "kenney")) rmdirSync(directory);
  };
  cleanup(join(output, "assets", "kenney"));
  return { written, unchanged, removed: before.unexpected.length };
}

function usage() {
  return `Usage: node scripts/import-kenney-assets.mjs [--source DIR] [--output ROOT_DIR] [--dry-run]\n\n` +
    `  --source   Kenney ZIP directory (default: ${DEFAULT_SOURCE})\n` +
    `  --output   Repository/output root containing assets/kenney/ and assets/media-index.json (default: ${DEFAULT_OUTPUT})\n` +
    `  --dry-run  Build in memory, compare with disk, write nothing; exit 1 on drift\n`;
}

function parseArgs(argv) {
  const options = { source: DEFAULT_SOURCE, output: DEFAULT_OUTPUT, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--source" || argument === "--output") {
      const value = argv[++index];
      if (!value) throw new Error(`${argument} 缺少目录`);
      options[argument.slice(2)] = resolve(value);
    } else throw new Error(`未知参数: ${argument}`);
  }
  return options;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(usage());
      return;
    }
    const built = buildImport(options.source);
    for (const warning of built.warnings) process.stderr.write(`Warning: ${warning}\n`);
    const stats = summarize(built);
    if (options.dryRun) {
      const comparison = inspectOutput(options.output, built);
      process.stdout.write(`${JSON.stringify({ dryRun: true, ...stats, ...comparison }, null, 2)}\n`);
      if (!comparison.ok) process.exitCode = 1;
      return;
    }
    const changes = applyOutput(options.output, built);
    process.stdout.write(`${JSON.stringify({ ok: true, dryRun: false, ...stats, ...changes }, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Kenney import failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
