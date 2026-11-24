import type { CoursePack } from "./course";
import type { ValidatedClassicPack } from "./classic/validate";

/**
 * isolate 级课程包缓存。缓存键同时包含 pack_key 与 sha256，避免旧版本或并发替换后的陈旧内容命中。
 * 只保存纯数据（已解析包 / 已校验 classic pack），不持有 R2 对象或请求上下文。
 */
const MAX_PACKS = 8;
const MAX_BYTES = 64 * 1024 * 1024;

interface CacheEntry {
  pack: CoursePack;
  bytes: number;
  validated?: ValidatedClassicPack;
}

const entries = new Map<string, CacheEntry>();
let totalBytes = 0;

function keyOf(packKey: string, sha256: string): string {
  return `${packKey}\u0000${sha256}`;
}

function touch(key: string): CacheEntry | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  // Map 的插入顺序即 LRU 顺序；命中后移到末尾。
  entries.delete(key);
  entries.set(key, entry);
  return entry;
}

function evict(): void {
  while (entries.size > MAX_PACKS || totalBytes > MAX_BYTES) {
    const oldest = entries.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    const entry = entries.get(oldest);
    entries.delete(oldest);
    if (entry) totalBytes -= entry.bytes;
  }
}

function upsert(
  packKey: string, sha256: string, bytes: number, pack: CoursePack, validated?: ValidatedClassicPack,
): void {
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > MAX_BYTES) return;
  const key = keyOf(packKey, sha256);
  const previous = entries.get(key);
  if (previous) {
    entries.delete(key);
    totalBytes -= previous.bytes;
  }
  entries.set(key, { pack, bytes, validated: validated ?? previous?.validated });
  totalBytes += bytes;
  evict();
}

/** 命中返回已解析并通过 sha256 校验的原始课程包。 */
export function getCachedCoursePack(packKey: string, sha256: string): CoursePack | undefined {
  return touch(keyOf(packKey, sha256))?.pack;
}

/** 仅缓存已解析并通过 sha256 校验的包；读取/解析/校验失败不要调用。 */
export function rememberCoursePack(packKey: string, sha256: string, bytes: number, pack: CoursePack): void {
  upsert(packKey, sha256, bytes, pack);
}

/** 命中返回已通过 classic zod 校验的包；未校验过的条目不会返回。 */
export function getCachedClassicPack(
  packKey: string, sha256: string,
): { pack: CoursePack; validated: ValidatedClassicPack } | undefined {
  const entry = touch(keyOf(packKey, sha256));
  if (!entry?.validated) return undefined;
  return { pack: entry.pack, validated: entry.validated };
}

/** 只在 assertValidClassicPack 成功后调用，避免把非法 classic 包缓存成“已校验”。 */
export function rememberClassicPack(
  packKey: string, sha256: string, bytes: number, pack: CoursePack, validated: ValidatedClassicPack,
): void {
  upsert(packKey, sha256, bytes, pack, validated);
}
