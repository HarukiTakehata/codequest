#!/usr/bin/env node
// classic 课程包验收：结构、关卡/对话、挑战/判题、许可、隐藏用例与路径安全。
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

const dir = resolve(process.argv[2] ?? "courses/classic-demo");
if (!existsSync(dir)) {
  console.error(`目录不存在: ${dir}`);
  process.exit(1);
}

const files = {};
function walk(current) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    if (entry.isDirectory()) walk(full);
    else files[relative(dir, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
  }
}
walk(dir);

// 旧 WebGAL 入口不再兼容：classic 入口固定为 classic/course.json。
for (const legacy of ["course.json", "start.txt"]) {
  if (files[legacy] !== undefined) {
    console.error(`❌ ${dir}: ${legacy} 是已废除的旧入口；classic 课程请使用 classic/course.json`);
    process.exit(1);
  }
}

const result = validateClassicPack(files);
if (!result.ok) {
  console.error(`❌ ${dir}: ${result.issues.length} 个问题`);
  for (const issue of result.issues) {
    console.error(`  - [${issue.code}] ${issue.path}${issue.jsonPath ? ` ${issue.jsonPath}` : ""}: ${issue.message}`);
  }
  process.exit(1);
}

const { stats } = result;
console.log(
  `✅ ${dir}: ${stats.files} 个文件，${stats.levels} 个关卡，${stats.dialogues} 段对话，` +
    `${stats.nodes} 个节点，${stats.challenges} 个挑战，${stats.hiddenCases} 个隐藏用例，校验通过`,
);
