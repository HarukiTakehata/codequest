#!/usr/bin/env node
// 课程包验收：按入口分派 classic 或 RPGJS（project.json + TMX/TSX + events/database）。
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

let validateClassicPack;
try {
  ({ validateClassicPack } = await import("../src/lib/classic/validate.ts"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_FILE_EXTENSION") throw error;
  const result = spawnSync(process.execPath, ["--experimental-strip-types", process.argv[1], ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

const dir = resolve(process.argv[2] ?? "courses/demo");
const errors = [];
const files = {};
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const safePath = (path) => /^[a-z0-9][a-z0-9._/-]*$/.test(path) && !path.split("/").some((part) => !part || part === "." || part === "..");
const allowedPath = /^(?:project\.json|maps\/[^/]+\.tmx|tilesets\/[^/]+\.tsx|media\/.+|sounds\/.+|events\/[^/]+\.json|database\/[^/]+\.json|challenges\/[^/]+\.json|judges\/[^/]+\.json|licenses\/[^/]+\.json|sealed\/judges\/[^/]+\.json)$/;

function walk(current) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    if (entry.isDirectory()) walk(full);
    else files[relative(dir, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
  }
}
if (!existsSync(dir)) { console.error(`目录不存在: ${dir}`); process.exit(1); }
walk(dir);

const classicEntry = files["classic/course.json"] !== undefined;
const classicLike = classicEntry || Object.keys(files).some((path) => path.startsWith("classic/"));
if (classicLike) {
  const result = validateClassicPack(files);
  if (!result.ok) {
    console.error(`❌ ${dir}: ${result.issues.length} 个问题`);
    for (const issue of result.issues) {
      console.error(`  - [${issue.code}] ${issue.path}${issue.jsonPath ? ` ${issue.jsonPath}` : ""}: ${issue.message}`);
    }
    process.exit(1);
  }
  const { stats } = result;
  console.log(`✅ ${dir}: ${stats.files} 个文件，${stats.levels} 个关卡，${stats.dialogues} 段对话，${stats.nodes} 个节点，${stats.challenges} 个挑战，${stats.hiddenCases} 个隐藏用例，校验通过`);
  process.exit(0);
}

const readJson = (path) => {
  try { return JSON.parse(files[path]); }
  catch { errors.push(`${path}: JSON 无法解析`); return null; }
};

for (const path of Object.keys(files)) {
  if (!safePath(path) || !allowedPath.test(path)) errors.push(`${path}: 非法或不在课程包白名单内的路径`);
  if (path === "course.json" || path === "start.txt") errors.push(`${path}: WebGAL 遗留格式已废除，请迁移到 project.json + events/*.json`);
}

const project = readJson("project.json");
const mapIds = new Set();
const mediaIds = new Set();
if (!project) {
  errors.push("缺少 project.json");
} else {
  for (const key of ["id", "slug", "title", "version", "engine", "start"]) {
    if (project[key] === undefined) errors.push(`project.json: 缺少 ${key}`);
  }
  if (project.editorSchema !== 1) errors.push("project.json: editorSchema 必须为 1");
  if (!Array.isArray(project.maps) || project.maps.length === 0) errors.push("project.json: 至少需要一张地图");
  if (!isRecord(project.start?.spawn) || !project.start?.mapId) errors.push("project.json: start 必须声明 mapId 与 spawn");
  for (const map of project.maps ?? []) {
    if (!map.id || !map.file || !map.width || !map.height) errors.push("project.json: maps[] 缺少 id/file/width/height");
    if (map.id && mapIds.has(map.id)) errors.push(`project.json: 地图 id 重复 ${map.id}`);
    if (map.id) mapIds.add(map.id);
    if (map.file && !files[map.file]) errors.push(`project.json: 地图文件不存在 ${map.file}`);
    if (map.width > 200 || map.height > 200) errors.push(`project.json: 地图 ${map.id} 超过 200×200 限制`);
  }
  const startMap = (project.maps ?? []).find((map) => map.id === project.start?.mapId);
  if (!startMap) errors.push(`project.json: 起始地图不存在 ${project.start?.mapId}`);
  else if (startMap.file && files[startMap.file]) {
    const tmx = files[startMap.file];
    const width = Number(tmx.match(/<map\b[^>]*\bwidth="(\d+)"/)?.[1]);
    const height = Number(tmx.match(/<map\b[^>]*\bheight="(\d+)"/)?.[1]);
    if (width !== startMap.width || height !== startMap.height) errors.push(`${startMap.file}: TMX 宽高与 project.json 不一致`);
    const collisionText = [...tmx.matchAll(/<layer\b[^>]*name="collision"[^>]*>([\s\S]*?)<\/layer>/g)]
      .map((match) => match[1].match(/<data\b[^>]*>([\s\S]*?)<\/data>/)?.[1] ?? "")
      .flatMap((data) => data.split(",").map((cell) => Number(cell.trim())));
    const { x, y } = project.start.spawn ?? {};
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height || collisionText[y * width + x] === 1) {
      errors.push("project.json: 出生点越界或位于碰撞格");
    }
  }
  for (const tileset of project.tilesets ?? []) {
    if (!tileset.id || !tileset.file || !files[tileset.file]) errors.push(`project.json: 图块集缺失 ${tileset.file ?? tileset.id}`);
    if (tileset.imageMediaId) mediaIds.add(tileset.imageMediaId);
  }
}

const challengeIds = new Set();
const challengeConfigs = new Map();
for (const [path, text] of Object.entries(files)) {
  if (!path.startsWith("challenges/") || !path.endsWith(".json")) continue;
  const challenge = readJson(path);
  if (!isRecord(challenge)) continue;
  for (const key of ["id", "title", "lang"]) if (!challenge[key]) errors.push(`${path}: 缺少 ${key}`);
  if (!challenge.judge && !(challenge.mode === "term" && challenge.termMode === "explore" && challenge.token)) errors.push(`${path}: 普通挑战缺少 judge`);
  if (!["javascript", "python", "cpp", "shell", "java"].includes(challenge.lang)) errors.push(`${path}: 不支持的语言 ${challenge.lang}`);
  if (challengeIds.has(challenge.id)) errors.push(`${path}: 挑战 id 重复 ${challenge.id}`);
  challengeIds.add(challenge.id); challengeConfigs.set(challenge.id, challenge);
  for (const goal of challenge.goals ?? []) if (!goal.id || !goal.text || !goal.check?.kind) errors.push(`${path}: goal 字段不完整`);
}

const judgeIds = new Set();
const judgeConfigs = new Map();
let hiddenCaseCount = 0;
for (const [path, text] of Object.entries(files)) {
  if (!/^(?:judges|sealed\/judges)\/[^/]+\.json$/.test(path)) continue;
  const judge = readJson(path);
  if (!isRecord(judge)) continue;
  const sealed = path.startsWith("sealed/");
  if (!judge.id) errors.push(`${path}: 缺少 id`);
  if (sealed !== (judge.sealed === true)) errors.push(`${path}: sealed 标记必须与所在目录一致`);
  if (judgeIds.has(judge.id)) errors.push(`${path}: 判题 id 重复 ${judge.id}`);
  judgeIds.add(judge.id); judgeConfigs.set(judge.id, judge);
  if (!Array.isArray(judge.cases) || judge.cases.length === 0) errors.push(`${path}: 至少需要一个测试点`);
  if (sealed) hiddenCaseCount += judge.cases?.length ?? 0;
  const kind = judge.kind ?? "oi";
  if (!["oi", "script"].includes(kind)) errors.push(`${path}: 未知判题类型 ${kind}`);
  const caseIds = new Set();
  for (const test of judge.cases ?? []) {
    if (!isRecord(test)) { errors.push(`${path}: 测试点必须是对象`); continue; }
    if (!test.id || !test.name) errors.push(`${path}: 测试点缺少 id/name`);
    if (caseIds.has(test.id)) errors.push(`${path}: 测试点 id 重复 ${test.id}`);
    caseIds.add(test.id);
    if (test.weight !== undefined && (!Number.isFinite(test.weight) || test.weight <= 0)) errors.push(`${path}: weight 必须是正数`);
    if (kind === "oi") {
      for (const key of ["stdin", "expected"]) if (typeof test[key] !== "string") errors.push(`${path}: 测试点缺少 ${key}`);
      if (test.mode && !["exact", "eol", "ws", "regex-line", "numeric-tol"].includes(test.mode)) errors.push(`${path}: 未知比对模式 ${test.mode}`);
    } else {
      if (!isRecord(test.expect) || Object.keys(test.expect).length === 0) errors.push(`${path}: 脚本测试点 expect 必须是非空对象`);
      if ("stdin" in test || "expected" in test || "mode" in test) errors.push(`${path}: 脚本测试点不能使用 OI 字段`);
      const runs = [test.call, test.fire, test.emit].filter((value) => value !== undefined);
      if (runs.length !== 1) errors.push(`${path}: 脚本测试点必须且只能指定 call/fire/emit 之一`);
    }
  }
}

for (const challenge of challengeConfigs.values()) {
  if (!challenge.judge) continue;
  const judge = judgeConfigs.get(challenge.judge);
  if (!judge) errors.push(`challenges/${challenge.id}.json: 判题配置 ${challenge.judge} 不存在`);
  else if ((judge.kind ?? "oi") === "script" && (challenge.lang !== "javascript" || (challenge.mode ?? "code") !== "code")) {
    errors.push(`challenges/${challenge.id}.json: 脚本判题要求 lang=javascript、mode=code`);
  }
}

const eventIds = new Set();
let blockCount = 0;
function checkBlocks(blocks, path) {
  if (!Array.isArray(blocks)) { errors.push(`${path}: blocks 必须是数组`); return; }
  const ids = new Set();
  const visit = (items, depth) => {
    if (depth > 8) { errors.push(`${path}: 块嵌套超过 8 层`); return; }
    for (const block of items) {
      if (!isRecord(block) || !block.id || !block.type) { errors.push(`${path}: 块缺少 id/type`); continue; }
      blockCount += 1;
      if (ids.has(block.id)) errors.push(`${path}: 块 id 重复 ${block.id}`);
      ids.add(block.id);
      if (block.type === "challenge" || block.type === "token") {
        if (!challengeIds.has(block.challengeId)) errors.push(`${path}: 挑战引用不存在 ${block.challengeId}`);
      }
      if (block.type === "changeMap" && !mapIds.has(block.mapId)) errors.push(`${path}: 地图引用不存在 ${block.mapId}`);
      if (block.type === "choice") for (const option of block.options ?? []) visit(option.then ?? [], depth + 1);
      if (block.type === "branch") { visit(block.then ?? [], depth + 1); visit(block.else ?? [], depth + 1); }
      if (block.type === "battle") { visit(block.onWin ?? [], depth + 1); visit(block.onLose ?? [], depth + 1); }
      if (block.type === "token") { visit(block.onSuccess ?? [], depth + 1); visit(block.onFail ?? [], depth + 1); }
      if ((block.type === "bgm" || block.type === "sfx") && block.mediaId) mediaIds.add(block.mediaId);
    }
  };
  visit(blocks, 1);
  if (ids.size > 200) errors.push(`${path}: 事件块超过 200 个`);
}
for (const [path, text] of Object.entries(files)) {
  if (!/^events\/[^/]+\.json$/.test(path)) continue;
  const event = readJson(path);
  if (!isRecord(event)) continue;
  if (!event.id || !event.name || !event.trigger?.on || !event.mode) errors.push(`${path}: 事件字段不完整`);
  if (event.id && eventIds.has(event.id)) errors.push(`${path}: 事件 id 重复 ${event.id}`);
  if (event.id) eventIds.add(event.id);
  checkBlocks(event.blocks, path);
}

const licenses = [];
for (const [path, text] of Object.entries(files)) {
  if (!/^licenses\/[^/]+\.json$/.test(path)) continue;
  const license = readJson(path);
  if (!isRecord(license)) continue;
  if (!license.id || !license.license || !license.author || !license.source || ((license.asset === undefined) === (license.pack === undefined))) {
    errors.push(`${path}: 许可记录字段不完整，必须且只能按 asset/pack 登记`);
  }
  licenses.push(license);
}
for (const path of Object.keys(files).filter((path) => /^(?:media|sounds)\//.test(path))) {
  const mediaId = path.replace(/^(?:media|sounds)\//, "").replace(/\.[^.]+$/, "");
  mediaIds.add(mediaId);
  if (!licenses.some((license) => license.asset === mediaId || (license.pack && mediaId.startsWith(`${license.pack}/`)))) {
    errors.push(`${path}: 缺少许可登记`);
  }
}

if (errors.length) {
  console.error(`❌ ${dir}: ${errors.length} 个问题`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(`✅ ${dir}: ${Object.keys(files).length} 个文件，${challengeIds.size} 个挑战，${blockCount} 个事件块，${hiddenCaseCount} 个隐藏用例，校验通过`);
