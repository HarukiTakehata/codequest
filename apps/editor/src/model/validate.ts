import { validateEventFile } from "./event-blocks";
import { isBlocked } from "./map-ops";
import { licenseProblemDetail, referencedMediaIds, unsafeAssetPath, type MediaCache } from "./media";
import { getEvents } from "./project";
import {
  MAX_BLOCKS_PER_EVENT, MAX_BLOCKS_PER_MAP, MAX_MAP_DIMENSION, isId,
  type EditorBundle, type ValidationIssue,
} from "./types";

function issue(code: string, severity: ValidationIssue["severity"], path: string, message: string, hint: string, jsonPath?: string): ValidationIssue {
  return { code, severity, path, jsonPath, message, hint };
}

/** Local pre-publish checks; the Worker remains authoritative for validation/build. */
export function validateBundle(bundle: EditorBundle, media: MediaCache | null = null): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!bundle.project.title?.trim()) issues.push(issue("PROJECT_TITLE_REQUIRED", "error", "project.json", "课程标题为空。", "在“课程信息”中填写标题。", "title"));
  if (!isId(bundle.project.slug)) issues.push(issue("PROJECT_SLUG_INVALID", "error", "project.json", "课程短名格式不正确。", "使用字母、数字、点、下划线或连字符，长度 1–64。", "slug"));
  if (bundle.project.editorSchema !== 1) issues.push(issue("SCHEMA_VERSION_UNSUPPORTED", "error", "project.json", "工程 schema 版本不受支持。", "升级编辑器或按迁移提示转换工程。", "editorSchema"));

  const mapIds = new Set<string>();
  for (const meta of bundle.project.maps) {
    const path = `maps/${meta.id}.tmx`;
    if (!isId(meta.id) || mapIds.has(meta.id)) issues.push(issue("MAP_ID_INVALID", "error", path, "地图 id 无效或重复。", "改为唯一且符合 id 规则的名称。", "id"));
    mapIds.add(meta.id);
    if (!Number.isInteger(meta.width) || !Number.isInteger(meta.height) || meta.width < 1 || meta.height < 1 || meta.width > MAX_MAP_DIMENSION || meta.height > MAX_MAP_DIMENSION) {
      issues.push(issue("MAP_DIMENSIONS", "error", path, "地图尺寸超出 1–200 格。", "在地图属性中修正宽高。", "dimensions"));
    }
    if (!/^maps\/[A-Za-z0-9._-]+\.tmx$/.test(meta.file)) issues.push(issue("MAP_FILE_INVALID", "error", path, "地图导出路径不合法。", "使用 maps/<id>.tmx 形式。", "file"));
  }
  const startMapId = bundle.project.start?.mapId ?? "";
  const startMap = bundle.maps[startMapId];
  if (!startMap) issues.push(issue("START_MAP_MISSING", "error", "project.json", "起始地图不存在。", "从地图列表选择一张已有地图作为起始地图。", "start.mapId"));
  else {
    const { x, y } = bundle.project.start.spawn;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= startMap.width || y >= startMap.height) {
      issues.push(issue("SPAWN_OUT_OF_BOUNDS", "error", `maps/${startMapId}.tmx`, "出生点在地图之外。", "在画布上重新放置出生点。", "start.spawn"));
    } else if (isBlocked(bundle, startMap, x, y)) {
      issues.push(issue("SPAWN_BLOCKED", "error", `maps/${startMapId}.tmx`, `出生点 (${x}, ${y}) 落在障碍上。`, "用 C 模式擦除该格障碍，或把出生点移到可通行格。", `start.spawn`));
    }
  }

  const events = getEvents(bundle);
  const eventIds = new Set(events.map((event) => event.id));
  let blocksPerMap = 0;
  for (const map of Object.values(bundle.maps)) {
    const path = `maps/${map.id}.tmx`;
    if (!map.layers.some((layer) => layer.kind === "tiles" && layer.id === "ground")) issues.push(issue("TILESET_MISSING", "error", path, "地图缺少 ground 视觉图层。", "恢复“地面”图层后再绘制。", "layers"));
    if (!map.layers.some((layer) => layer.kind === "collision")) issues.push(issue("COLLISION_LAYER_MISSING", "error", path, "地图缺少障碍层。", "新增一个障碍图层。", "layers"));
    const duplicateLayerIds = map.layers.map((layer) => layer.id).filter((id, index, all) => all.indexOf(id) !== index);
    for (const id of new Set(duplicateLayerIds)) issues.push(issue("LAYER_ID_DUPLICATE", "error", path, `图层 id “${id}” 重复。`, "给图层一个唯一 id。", "layers"));
    for (const layer of map.layers) {
      if (layer.data.length !== map.width * map.height) {
        issues.push(issue("LAYER_SIZE_MISMATCH", "error", path, `图层“${layer.name}”格数与地图尺寸不符。`, "重新调整地图尺寸或恢复图层数据。", `layers/${layer.id}/data`));
      }
      for (const cell of layer.data) {
        if (cell && typeof cell === "object" && !bundle.tilesets[cell.tilesetId]) {
          issues.push(issue("TILESET_REF_BROKEN", "error", path, `图块引用了不存在的图块素材集“${cell.tilesetId}”。`, "从素材面板重新选择图块，或重建该图块素材集。", `layers/${layer.id}/data`));
          break;
        }
      }
    }
    for (const object of map.objects) {
      if (!eventIds.has(object.eventId)) issues.push(issue("EVENT_REF_BROKEN", "error", path, `地图对象引用了不存在的事件“${object.eventId}”。`, "在右侧事件面板选择已有事件，或新建同名事件。", `objects/${object.id}.eventId`));
      if (object.kind === "zone" && ((object.width ?? 0) < 1 || (object.height ?? 0) < 1)) {
        issues.push(issue("EVENT_ZONE_SIZE", "error", path, "事件区域宽高必须至少为 1 格。", "拖动更大的矩形区域。", `objects/${object.id}`));
      }
      const event = events.find((item) => item.id === object.eventId);
      if (event && event.trigger.on === "enterZone" && object.kind !== "zone") {
        issues.push(issue("EVENT_TRIGGER_MISMATCH", "error", path, `事件“${event.name}”使用进入区域触发，却挂在点对象上。`, "改用区域工具重新放置该事件，或把触发方式改为互动键。", `objects/${object.id}`));
      }
    }
  }

  for (const event of events) {
    const path = `events/${event.id}.json`;
    for (const message of validateEventFile(event)) issues.push(issue("EVENT_BLOCK_INVALID", "error", path, `事件块数据错误：${message}。`, "修正该块字段后重试。", "blocks"));
    if (event.blocks.length > MAX_BLOCKS_PER_EVENT) issues.push(issue("BUDGET_EXCEEDED", "error", path, "单个事件最多 200 个块。", "拆分事件或删除多余块。", "blocks"));
    for (const block of event.blocks) {
      const record = block as unknown as Record<string, unknown>;
      if (block.type === "changeMap" && typeof record.mapId === "string" && !bundle.maps[record.mapId]) {
        issues.push(issue("MAP_REF_BROKEN", "error", path, `切换地图指向不存在的地图“${record.mapId}”。`, "从下拉列表选择已有地图。", "blocks[].mapId"));
      }
      if (block.type === "challenge" || block.type === "token") {
        const challengeId = String(record.challengeId ?? "");
        if (isId(challengeId) && !Object.keys(bundle.files).some((file) => file === `challenges/${challengeId}.json`)) {
          issues.push(issue("CHALLENGE_REF_BROKEN", "warning", path, `挑战“${challengeId}”尚无配置文件。`, "在挑战面板创建该挑战，或改用已有挑战 id。", "blocks[].challengeId"));
        }
      }
    }
    blocksPerMap += event.blocks.length;
  }
  if (blocksPerMap > MAX_BLOCKS_PER_MAP) issues.push(issue("BUDGET_EXCEEDED", "warning", "events/", `工程内事件块总数 ${blocksPerMap} 超过建议的 ${MAX_BLOCKS_PER_MAP}。`, "拆分内容到多个工程或精简事件。", undefined));

  const referenced = referencedMediaIds(bundle);
  if (!media) {
    if (referenced.length) issues.push(issue("MEDIA_INDEX_UNAVAILABLE", "info", "assets/media-index.json", "素材索引不可用，仅完成本地结构校验。", "联网后刷新页面以加载素材许可信息；当前工程仍保存在本地。"));
  } else {
    for (const ref of referenced) {
      const asset = media.byId.get(ref.id);
      if (!asset) {
        issues.push(issue("MEDIA_NOT_FOUND", "error", ref.path.split(" → ")[0], `素材“${ref.id}”不在素材索引中。`, "从素材面板重新选择素材。", ref.path));
        continue;
      }
      if (unsafeAssetPath(asset.path)) issues.push(issue("PATH_UNSAFE", "error", ref.path.split(" → ")[0], `素材路径“${asset.path}”不合法。`, "只使用小写 ASCII、仓库相对路径。", ref.path));
      const problem = licenseProblemDetail(asset, bundle, media.packs.get(asset.pack));
      if (problem) {
        const fields = problem.missing.map((item) => item === "author" ? "作者" : item === "source" ? "来源链接" : "许可").join("、");
        const message = problem.code === "unknown"
          ? `素材“${asset.id}”的许可“${asset.license || "空"}”无法识别。`
          : `素材“${asset.id}”缺少${fields}登记。`;
        const hint = problem.code === "unknown"
          ? "选择 CC0 或许可明确的素材包。"
          : "在素材面板点击素材，许可会按 packs 元数据自动登记；缺失项请手动补齐。";
        issues.push(issue(problem.code === "unknown" ? "LICENSE_UNKNOWN" : "LICENSE_ATTRIBUTION", "error", ref.path.split(" → ")[0], message, hint, ref.path));
      }
    }
  }
  return issues;
}

/** Local checks and server issues share one list; identical code/path/message is shown once. */
export function mergeIssues(local: readonly ValidationIssue[], remote: readonly ValidationIssue[]): ValidationIssue[] {
  const seen = new Set<string>();
  const result: ValidationIssue[] = [];
  for (const issue of [...local, ...remote]) {
    const key = [issue.code, issue.path, issue.jsonPath ?? "", issue.message].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(issue);
  }
  return result;
}

export function summarize(issues: readonly ValidationIssue[]): { errors: number; warnings: number; infos: number } {
  return {
    errors: issues.filter((item) => item.severity === "error").length,
    warnings: issues.filter((item) => item.severity === "warning").length,
    infos: issues.filter((item) => item.severity === "info").length,
  };
}
