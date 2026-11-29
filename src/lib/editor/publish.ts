import type { Database, DbStatement } from "../../db";
import type { Env, UserRow } from "../../types";
import { sha256Hex } from "../crypto";
import { HttpError } from "../http-error";
import { newId } from "../ids";
import { nowIso } from "../time";
import type { LicenseEntry } from "../course-format";
import type { BuiltFile, PreparedBuild } from "./build";
import type { CatalogMedia, MediaCatalog } from "./validate";

export interface CourseVersionRow {
  id: string;
  course_id: string;
  version: string;
  status: "ready" | "published" | "failed";
  manifest_key: string;
  manifest_sha: string;
  size_bytes: number;
  file_count: number;
  created_by: string | null;
  created_at: string;
  published_at: string | null;
}

export interface PublishResult {
  courseId: string;
  version: string;
  artifactSha256: string;
  publishedAt: string;
}

function licenseCovers(license: LicenseEntry, media: CatalogMedia): boolean {
  return license.asset === media.mediaId || Boolean(license.pack && (media.pack === license.pack || media.mediaId.startsWith(`${license.pack}/`)));
}

export async function loadMediaCatalog(db: Database): Promise<MediaCatalog> {
  const [assets, licenses] = await Promise.all([
    db.prepare("SELECT media_id, sha256, path, mime, size, pack FROM media_assets WHERE status = 'ready'").all<{
      media_id: string; sha256: string; path: string; mime: string; size: number; pack: string | null;
    }>(),
    db.prepare("SELECT id, asset, pack, license, author, source, evidence, registered_at AS registeredAt FROM asset_licenses").all<Omit<LicenseEntry, "registeredAt"> & { registeredAt: string }>(),
  ]);
  const catalog = new Map<string, CatalogMedia>();
  for (const asset of assets.results) {
    const base: CatalogMedia = {
      mediaId: asset.media_id, path: asset.path, mime: asset.mime, size: asset.size, sha256: asset.sha256, pack: asset.pack,
    };
    const license = licenses.results.find((candidate) => licenseCovers(candidate, base));
    catalog.set(asset.media_id, { ...base, ...(license ? { license } : {}) });
  }
  return catalog;
}

async function ensureBlob(bucket: R2Bucket, file: BuiltFile): Promise<void> {
  const key = `blob/${file.sha256}`;
  const existing = await bucket.get(key);
  if (existing) {
    if (existing.size !== file.size) throw new HttpError(422, "E_HASH_MISMATCH", `已存在 blob 大小不符: ${file.sha256}`);
    const bytes = new Uint8Array(await existing.arrayBuffer());
    if (await sha256Hex(bytes) !== file.sha256) throw new HttpError(422, "E_HASH_MISMATCH", `已存在 blob 哈希不符: ${file.sha256}`);
    return;
  }
  await bucket.put(key, file.bytes, {
    httpMetadata: { contentType: file.mime },
    customMetadata: { sha256: file.sha256, layer: file.layer },
  });
  const uploaded = await bucket.get(key);
  if (!uploaded || uploaded.size !== file.size) throw new HttpError(503, "STORAGE_UNAVAILABLE", "blob 写入后校验失败");
  const bytes = new Uint8Array(await uploaded.arrayBuffer());
  if (await sha256Hex(bytes) !== file.sha256) throw new HttpError(422, "E_HASH_MISMATCH", `blob 写入后哈希不符: ${file.sha256}`);
}

async function uploadTextBlob(bucket: R2Bucket, key: string, text: string, mime: string, sha256: string, size: number): Promise<boolean> {
  const existing = await bucket.get(key);
  if (existing) {
    if (existing.size !== size || await sha256Hex(await existing.text()) !== sha256) {
      throw new HttpError(422, "E_HASH_MISMATCH", `对象已存在但内容不一致: ${key}`);
    }
    return false;
  }
  await bucket.put(key, text, { httpMetadata: { contentType: mime }, customMetadata: { sha256 } });
  const uploaded = await bucket.get(key);
  if (!uploaded || uploaded.size !== size || await sha256Hex(await uploaded.text()) !== sha256) {
    throw new HttpError(503, "STORAGE_UNAVAILABLE", `对象写入后校验失败: ${key}`);
  }
  return true;
}

function auditStatement(
  db: Database, user: UserRow, courseId: string, versionId: string, metadata: Record<string, unknown>, now: string,
): DbStatement {
  return db.prepare(`INSERT INTO admin_audit_events
    (id, actor_id, actor_username, actor_email, action, target_type, target_id, metadata_json, created_at)
    SELECT ?1, ?2, ?3, ?4, 'course_published', 'course', ?5, ?6, ?7
    WHERE EXISTS (SELECT 1 FROM courses WHERE id = ?5 AND current_version_id = ?8)`)
    .bind(newId("adt"), user.id, user.username, user.email, courseId, JSON.stringify(metadata), now, versionId);
}

function existingResult(row: CourseVersionRow): PublishResult {
  return {
    courseId: row.course_id,
    version: row.version,
    artifactSha256: row.manifest_sha,
    publishedAt: row.published_at ?? row.created_at,
  };
}

export async function publishEditorCourse(
  env: Env, db: Database, user: UserRow,
  input: { courseId: string; version: string }, build: PreparedBuild,
): Promise<PublishResult> {
  if (!env.CQ_CONTENT || !env.CQ_SEALED) {
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_CONTENT/CQ_SEALED R2 绑定未配置，无法发布");
  }
  const project = build.validation.project!;
  if (input.courseId !== project.id || input.version !== project.version) {
    throw new HttpError(400, "INVALID_REQUEST", "courseId/version 必须与 project.json 一致");
  }
  const artifactText = build.generatedFiles["artifact.json"]!;
  const artifactBytes = new TextEncoder().encode(artifactText);
  const artifactSha256 = await sha256Hex(artifactText);
  const courseId = input.courseId;
  const version = input.version;
  const manifestKey = `manifests/${courseId}/${version}.json`;
  const course = await db.prepare("SELECT * FROM courses WHERE id = ?1").bind(courseId).first<{
    id: string; slug: string; title: string; version: number; current_version_id: string | null; created_by: string | null;
  }>();
  if (course && user.role !== "admin" && course.created_by !== user.id) {
    const draft = await db.prepare("SELECT owner_id FROM editor_drafts WHERE course_id = ?1").bind(courseId).first<{ owner_id: string }>();
    if (draft?.owner_id !== user.id) throw new HttpError(403, "EDITOR_FORBIDDEN", "只能编辑自己创建或负责的课程");
  }
  if (course && course.slug !== project.slug) throw new HttpError(409, "VERSION_CONFLICT", "课程 id 已绑定其他 slug");
  const slugOwner = await db.prepare("SELECT id FROM courses WHERE slug = ?1 AND id <> ?2").bind(project.slug, courseId).first<{ id: string }>();
  if (slugOwner) throw new HttpError(409, "VERSION_CONFLICT", "课程 slug 已被其他课程占用");
  const existingVersion = await db.prepare("SELECT * FROM course_versions WHERE course_id = ?1 AND version = ?2")
    .bind(courseId, version).first<CourseVersionRow>();
  if (existingVersion) {
    if (existingVersion.status === "published" && existingVersion.manifest_sha === artifactSha256) return existingResult(existingVersion);
    throw new HttpError(409, "VERSION_CONFLICT", "相同 courseId+version 已存在且内容不同");
  }
  const previous = await db.prepare("SELECT * FROM course_versions WHERE course_id = ?1 AND status = 'published'")
    .bind(courseId).first<CourseVersionRow>();

  const draftSha256 = await sha256Hex(build.draftJson);
  const draftBytes = new TextEncoder().encode(build.draftJson).byteLength;
  // 所有对象先落 R2 并复算哈希；D1 指针保持旧值，失败时不会出现半版本。
  let manifestCreated = false;
  try {
    for (const file of build.contentFiles) await ensureBlob(env.CQ_CONTENT, file);
    for (const file of build.sealedFiles) await ensureBlob(env.CQ_SEALED, file);
    manifestCreated = await uploadTextBlob(env.CQ_CONTENT, manifestKey, artifactText, "application/json", artifactSha256, artifactBytes.byteLength);
    await uploadTextBlob(env.CQ_CONTENT, `blob/${draftSha256}`, build.draftJson, "application/json", draftSha256, draftBytes);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "R2 发布存储写入失败，请稍后重试");
  }

  const now = nowIso();
  const versionId = newId("ver");
  const statements: DbStatement[] = [];
  if (!course) {
    statements.push(db.prepare(`INSERT INTO courses
      (id, slug, title, summary, langs, difficulty, entry, version, pack_json, pack_key, bytes, sha256, enabled, created_by, created_at, updated_at, current_version_id)
      VALUES (?1,?2,?3,?4,?5,?6,'project.json',1,NULL,?7,?8,?9,1,?10,?11,?11,NULL)`)
      .bind(courseId, project.slug, project.title, project.summary, project.langs.join(","), project.difficulty,
        manifestKey, artifactBytes.byteLength, artifactSha256, user.id, now));
  }
  statements.push(db.prepare(`INSERT INTO course_versions
    (id, course_id, version, status, manifest_key, manifest_sha, size_bytes, file_count, created_by, created_at, published_at)
    VALUES (?1,?2,?3,'ready',?4,?5,?6,?7,?8,?9,NULL)`)
    .bind(versionId, courseId, version, manifestKey, artifactSha256, artifactBytes.byteLength, build.contentFiles.length, user.id, now));
  const allFiles = [...build.contentFiles, ...build.sealedFiles];
  const uniqueBlobs = new Map(allFiles.map((file) => [file.sha256, file]));
  for (const file of uniqueBlobs.values()) {
    statements.push(db.prepare("INSERT OR IGNORE INTO blobs (sha256, size, mime) VALUES (?1,?2,?3)").bind(file.sha256, file.size, file.mime));
  }
  for (const file of allFiles) {
    statements.push(db.prepare(`INSERT INTO version_blobs (version_id, path, sha256, size, mime, layer)
      VALUES (?1,?2,?3,?4,?5,?6)`).bind(versionId, file.path, file.sha256, file.size, file.mime, file.layer));
  }
  if (previous) {
    statements.push(db.prepare(`UPDATE course_versions SET status = 'ready'
      WHERE id = ?1 AND status = 'published' AND EXISTS (
        SELECT 1 FROM courses WHERE id = ?2 AND current_version_id = ?1)`)
      .bind(previous.id, courseId));
  }
  statements.push(db.prepare("UPDATE course_versions SET status = 'published', published_at = ?1 WHERE id = ?2 AND status = 'ready'").bind(now, versionId));
  const pointerIndex = statements.length;
  statements.push(db.prepare(`UPDATE courses SET slug=?2, title=?3, summary=?4, langs=?5, difficulty=?6,
    version=?13, pack_json=NULL, pack_key=?7, bytes=?8, sha256=?9, updated_at=?10, current_version_id=?11
    WHERE id=?1 AND current_version_id IS ?12`)
    .bind(courseId, project.slug, project.title, project.summary, project.langs.join(","), project.difficulty,
      manifestKey, artifactBytes.byteLength, artifactSha256, now, versionId, previous?.id ?? null, (course?.version ?? 0) + 1));
  statements.push(auditStatement(db, user, courseId, versionId, {
    course_id: courseId, version, manifest_sha: artifactSha256, file_count: build.contentFiles.length,
    sealed_file_count: build.sealedFiles.length, hidden_case_count: build.artifact.sealed.hiddenCaseCount,
  }, now));
  statements.push(db.prepare(`INSERT INTO editor_drafts (course_id, owner_id, draft_key, draft_sha, project_json, updated_at)
    SELECT ?1,?2,?3,?4,?5,?6 WHERE EXISTS (
      SELECT 1 FROM courses WHERE id = ?1 AND current_version_id = ?7)
    ON CONFLICT(course_id) DO UPDATE SET owner_id=excluded.owner_id, draft_key=excluded.draft_key,
      draft_sha=excluded.draft_sha, project_json=excluded.project_json, updated_at=excluded.updated_at
    WHERE EXISTS (SELECT 1 FROM courses WHERE id = excluded.course_id AND current_version_id = ?7)`)
    .bind(courseId, user.id, `blob/${draftSha256}`, draftSha256, JSON.stringify(project), now, versionId));
  if (previous) {
    statements.push(db.prepare(`DELETE FROM version_blobs WHERE version_id = ?1 AND EXISTS (
      SELECT 1 FROM courses WHERE id = ?2 AND current_version_id = ?3)`).bind(previous.id, courseId, versionId));
    statements.push(db.prepare(`DELETE FROM course_versions WHERE id = ?1 AND EXISTS (
      SELECT 1 FROM courses WHERE id = ?2 AND current_version_id = ?3)`).bind(previous.id, courseId, versionId));
  }
  try {
    const results = await db.batch(statements);
    if (results[pointerIndex]?.changes !== 1) {
      await db.batch([
        db.prepare("DELETE FROM version_blobs WHERE version_id = ?1").bind(versionId),
        db.prepare("DELETE FROM course_versions WHERE id = ?1").bind(versionId),
      ]).catch(() => undefined);
      throw new HttpError(409, "VERSION_CONFLICT", "课程版本指针已变化，请重试");
    }
  } catch (error) {
    const conflict = await db.prepare("SELECT * FROM course_versions WHERE course_id = ?1 AND version = ?2")
      .bind(courseId, version).first<CourseVersionRow>();
    if (conflict?.status === "published" && conflict.manifest_sha === artifactSha256) return existingResult(conflict);
    if (manifestCreated) await env.CQ_CONTENT.delete(manifestKey).catch(() => undefined);
    if (error instanceof HttpError) throw error;
    if (/UNIQUE constraint failed/i.test(error instanceof Error ? error.message : String(error))) {
      throw new HttpError(409, "VERSION_CONFLICT", "课程版本冲突，请重试");
    }
    throw error;
  }
  // 单版本模型：指针切换成功后旧 manifest 立即不可达；旧独占 blob 交由 GC。
  if (previous) await env.CQ_CONTENT.delete(previous.manifest_key).catch(() => undefined);
  return { courseId, version, artifactSha256, publishedAt: now };
}
