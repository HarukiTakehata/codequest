import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context";
import type { Database } from "../db";
import { idSchema, LICENSE_NAMES, mediaIdSchema } from "../lib/course-format";
import { sha256Hex } from "../lib/crypto";
import { readCoursePack } from "../lib/course";
import { HttpError } from "../lib/http-error";
import { newId } from "../lib/ids";
import { nowIso } from "../lib/time";
import type { CourseRow, UserRow } from "../types";
import {
  decodeBase64, extensionForMime, isMediaPath, isSafeEditorPath, mimeForPath,
  normalizeEditorBundle,
} from "../lib/editor/bundle";
import { buildEditorBundle, type ArtifactManifest } from "../lib/editor/build";
import { EDITOR_LIMITS, editorSchema } from "../lib/editor/schema";
import { loadMediaCatalog, publishEditorCourse } from "../lib/editor/publish";
import { validateEditorBundle } from "../lib/editor/validate";
import { requireStaff, requireUser } from "../middleware/identity";

export const editorRoutes = new Hono<AppEnv>();
editorRoutes.use("*", requireUser, requireStaff);

const fileTreeSchema = z.record(z.string(), z.string());
const structuredBundleSchema = z.object({
  project: z.unknown(),
  maps: z.record(z.string(), z.unknown()).optional(),
  tilesets: z.record(z.string(), z.unknown()).optional(),
  files: fileTreeSchema.optional(),
}).strict();
const bundleSchema = z.union([fileTreeSchema, structuredBundleSchema]);
const validateRequestSchema = z.object({ files: bundleSchema }).strict();
const publishRequestSchema = z.object({
  courseId: idSchema,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/, "version 必须是 semver"),
  files: bundleSchema,
  options: z.object({ replaceDraft: z.boolean().optional() }).strict().optional(),
}).strict();
const uploadLicenseSchema = z.object({
  asset: mediaIdSchema.optional(),
  pack: idSchema.optional(),
  license: z.string().trim().min(1).max(120),
  author: z.string().trim().min(1).max(200),
  source: z.string().trim().min(1).max(1000),
  evidence: z.string().trim().max(2000).optional(),
}).strict().refine((value) => (value.asset === undefined) !== (value.pack === undefined), "许可必须且只能按 asset 或 pack 登记");
const mediaRequestSchema = z.object({
  name: z.string().min(1).max(240),
  mime: z.string().min(1).max(100),
  bytesBase64: z.string().min(1).max(EDITOR_LIMITS.maxMediaRequestBytes),
  license: uploadLicenseSchema,
}).strict();

async function parseBoundedJson<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T, maxBytes: number): Promise<z.infer<T>> {
  const declared = Number(c.req.header("Content-Length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", `请求体超过 ${maxBytes} 字节限制`);
  const text = await c.req.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", `请求体超过 ${maxBytes} 字节限制`);
  let value: unknown;
  try { value = JSON.parse(text) as unknown; }
  catch { throw new HttpError(400, "INVALID_REQUEST", "请求体必须是合法 JSON"); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "请求字段不合法");
  return parsed.data;
}

editorRoutes.get("/schema", (c) => c.json(editorSchema()));

editorRoutes.post("/validate", async (c) => {
  const body = await parseBoundedJson(c, validateRequestSchema, EDITOR_LIMITS.maxProjectBytes + 2 * 1024 * 1024);
  const catalog = await loadMediaCatalog(c.get("db"));
  const result = await validateEditorBundle(normalizeEditorBundle(body.files), catalog);
  return c.json({ ok: result.ok, diagnostics: result.diagnostics, summary: result.summary, issues: result.issues, stats: result.stats });
});

editorRoutes.post("/build", async (c) => {
  const body = await parseBoundedJson(c, validateRequestSchema, EDITOR_LIMITS.maxProjectBytes + 2 * 1024 * 1024);
  const catalog = await loadMediaCatalog(c.get("db"));
  const build = await buildEditorBundle(normalizeEditorBundle(body.files), catalog);
  return c.json({ artifact: build.artifact, generatedFiles: build.generatedFiles, mediaPlan: build.mediaPlan, warnings: build.warnings });
});

editorRoutes.post("/publish", async (c) => {
  const body = await parseBoundedJson(c, publishRequestSchema, EDITOR_LIMITS.maxProjectBytes + 2 * 1024 * 1024);
  const catalog = await loadMediaCatalog(c.get("db"));
  const build = await buildEditorBundle(normalizeEditorBundle(body.files), catalog);
  const result = await publishEditorCourse(c.env, c.get("db"), c.get("user"), { courseId: body.courseId, version: body.version }, build);
  return c.json(result);
});

interface EditorCourseRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  langs: string;
  difficulty: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  current_version_id: string | null;
  published_version: string | null;
  published_at: string | null;
  draft_owner: string | null;
  draft_updated_at: string | null;
  entry: string;
  course_version: number;
}

function canEdit(user: UserRow, row: Pick<EditorCourseRow, "created_by" | "draft_owner">): boolean {
  return user.role === "admin" || row.created_by === user.id || row.draft_owner === user.id;
}

const COURSE_SELECT = `SELECT c.id, c.slug, c.title, c.summary, c.langs, c.difficulty, c.created_by,
  c.created_at, c.updated_at, c.current_version_id, c.version AS course_version, c.entry,
  cv.version AS published_version, cv.published_at,
  d.owner_id AS draft_owner, d.updated_at AS draft_updated_at
  FROM courses c
  LEFT JOIN course_versions cv ON cv.id = c.current_version_id
  LEFT JOIN editor_drafts d ON d.course_id = c.id`;

function courseSummary(row: EditorCourseRow, user: UserRow) {
  const kind = row.entry === "classic/course.json" ? "classic" as const : "rpgjs" as const;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    // classic 课程没有 course_versions 指针，上传成功即视为已发布；
    // RPGJS 只有经过编辑器原子发布才以发布版本号展示，否则仍显示草稿。
    version: kind === "classic" ? String(row.course_version ?? 1) : row.published_version ?? "draft",
    updatedAt: row.draft_updated_at ?? row.published_at ?? row.updated_at,
    canEdit: canEdit(user, row),
    status: kind === "classic"
      ? (row.course_version > 0 ? "published" as const : "draft" as const)
      : (row.published_version ? "published" as const : "draft" as const),
    kind,
  };
}

editorRoutes.get("/courses", async (c) => {
  const user = c.get("user");
  const rows = await c.get("db").prepare(`${COURSE_SELECT} ORDER BY c.updated_at DESC, c.id DESC`).all<EditorCourseRow>();
  return c.json({ courses: rows.results.filter((row) => canEdit(user, row)).map((row) => courseSummary(row, user)) });
});

async function editableCourse(db: Database, user: UserRow, id: string): Promise<EditorCourseRow> {
  const row = await db.prepare(`${COURSE_SELECT} WHERE c.id = ?1`).bind(id).first<EditorCourseRow>();
  if (!row) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在");
  if (!canEdit(user, row)) throw new HttpError(403, "EDITOR_FORBIDDEN", "无权编辑该课程");
  return row;
}

async function readContentObject(env: AppEnv["Bindings"], key: string): Promise<string> {
  if (!env.CQ_CONTENT) throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_CONTENT R2 绑定未配置");
  const object = await env.CQ_CONTENT.get(key);
  if (!object) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程内容对象缺失");
  return object.text();
}

/**
 * Permanently removes one course the caller created (or any course for admins).
 * Learner progress and all version pointers go with it; media blobs stay because
 * they can be shared by other courses.
 */
editorRoutes.delete("/courses/:id", async (c) => {
  const user = c.get("user");
  const db = c.get("db");
  const row = await editableCourse(db, user, c.req.param("id"));
  if (user.role !== "admin" && row.created_by !== user.id) {
    throw new HttpError(403, "EDITOR_FORBIDDEN", "只有课程创建者或管理员可以删除课程");
  }
  const stored = await db.prepare("SELECT * FROM courses WHERE id = ?1").bind(row.id).first<CourseRow>();
  if (!stored) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在");
  const versions = await db.prepare("SELECT manifest_key FROM course_versions WHERE course_id = ?1")
    .bind(row.id).all<{ manifest_key: string }>();
  const now = nowIso();
  const results = await db.batch([
    db.prepare(`INSERT INTO admin_audit_events
      (id, actor_id, actor_username, actor_email, action, target_type, target_id, metadata_json, created_at)
      SELECT ?1, ?2, ?3, ?4, 'course_deleted', 'course', ?5, ?6, ?7
      WHERE EXISTS (SELECT 1 FROM courses WHERE id = ?5)`)
      .bind(newId("adt"), user.id, user.username, user.email, row.id,
        JSON.stringify({ slug: row.slug, title: row.title, kind: row.entry === "classic/course.json" ? "classic" : "rpgjs" }), now),
    db.prepare("UPDATE courses SET current_version_id = NULL WHERE id = ?1").bind(row.id),
    db.prepare("DELETE FROM progress WHERE course_id = ?1").bind(row.id),
    db.prepare("DELETE FROM editor_drafts WHERE course_id = ?1").bind(row.id),
    db.prepare("DELETE FROM course_versions WHERE course_id = ?1").bind(row.id),
    db.prepare("DELETE FROM courses WHERE id = ?1").bind(row.id),
  ]);
  if (results[results.length - 1]!.changes !== 1) {
    throw new HttpError(409, "COURSE_DELETE_CONFLICT", "课程已被其他操作修改，请刷新后重试");
  }
  const keys = [stored.pack_key, ...versions.results.map((version) => version.manifest_key)]
    .filter((key): key is string => Boolean(key));
  await Promise.allSettled([
    ...(c.env.CQ_CONTENT ? keys.map((key) => c.env.CQ_CONTENT!.delete(key)) : []),
    ...(c.env.CQ_SEALED ? keys.map((key) => c.env.CQ_SEALED!.delete(key)) : []),
  ]);
  return c.json({ deleted: true as const, courseId: row.id });
});

editorRoutes.get("/courses/:id", async (c) => {
  const user = c.get("user");
  const row = await editableCourse(c.get("db"), user, c.req.param("id"));
  if (row.entry === "classic/course.json") {
    const legacy = await c.get("db").prepare("SELECT * FROM courses WHERE id = ?1").bind(row.id).first<CourseRow>();
    if (!legacy) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在");
    const pack = await readCoursePack(c.env, legacy);
    // Sealed judges never reach the browser, even when re-opening a published classic course.
    const contentFiles = Object.fromEntries(Object.entries(pack).filter(([path]) => !path.startsWith("sealed/")));
    return c.json({
      course: courseSummary(row, user),
      project: null,
      contentFiles,
      media: [],
    });
  }
  const draft = await c.get("db").prepare("SELECT draft_key, project_json FROM editor_drafts WHERE course_id = ?1")
    .bind(row.id).first<{ draft_key: string; project_json: string }>();
  if (draft) {
    const raw = JSON.parse(await readContentObject(c.env, draft.draft_key)) as unknown;
    const bundle = normalizeEditorBundle(raw);
    const catalog = await loadMediaCatalog(c.get("db"));
    const validation = await validateEditorBundle(bundle, catalog);
    const contentFiles = Object.fromEntries(Object.entries(validation.files).filter(([path]) => !path.startsWith("sealed/")));
    return c.json({
      course: courseSummary(row, user),
      project: JSON.parse(draft.project_json) as unknown,
      contentFiles,
      media: validation.media.map(({ mediaId, path, mime, size, sha256 }) => ({ mediaId, path, mime, size, sha256 })),
    });
  }
  if (!row.current_version_id) {
    const legacy = await c.get("db").prepare("SELECT * FROM courses WHERE id = ?1").bind(row.id).first<CourseRow>();
    if (!legacy) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在");
    const pack = await readCoursePack(c.env, legacy);
    const validation = await validateEditorBundle(normalizeEditorBundle(pack), await loadMediaCatalog(c.get("db")));
    const contentFiles = Object.fromEntries(Object.entries(validation.files).filter(([path]) => !path.startsWith("sealed/")));
    return c.json({
      course: courseSummary(row, user),
      project: validation.project ?? null,
      contentFiles,
      media: validation.media.map(({ mediaId, path, mime, size, sha256 }) => ({ mediaId, path, mime, size, sha256 })),
    });
  }
  const version = await c.get("db").prepare("SELECT manifest_key FROM course_versions WHERE id = ?1")
    .bind(row.current_version_id).first<{ manifest_key: string }>();
  if (!version) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程版本指针损坏");
  const artifact = JSON.parse(await readContentObject(c.env, version.manifest_key)) as ArtifactManifest;
  const contentFiles: Record<string, string> = {};
  const media: Array<{ mediaId: string; path: string; mime: string; size: number; sha256: string }> = [];
  for (const file of artifact.files) {
    if (file.path.startsWith("sealed/")) continue;
    if (isMediaPath(file.path)) {
      const registered = await c.get("db").prepare("SELECT media_id FROM media_assets WHERE path = ?1 AND sha256 = ?2 LIMIT 1")
        .bind(file.path, file.sha256).first<{ media_id: string }>();
      media.push({ mediaId: registered?.media_id ?? file.path.replace(/^(?:media|sounds)\//, "").replace(/\.[^.]+$/, ""), path: file.path, mime: file.mime, size: file.size, sha256: file.sha256 });
    } else {
      contentFiles[file.path] = await readContentObject(c.env, `blob/${file.sha256}`);
    }
  }
  return c.json({
    course: courseSummary(row, user),
    project: JSON.parse(contentFiles["project.json"] ?? "null") as unknown,
    contentFiles,
    media,
  });
});

/**
 * Course-only thumbnail bytes. The editor never hot-links third-party images:
 * a sha must resolve to a registered media/ or sounds/ blob, and sealed paths
 * are excluded by construction.
 */
editorRoutes.get("/courses/:id/media/:sha", async (c) => {
  await editableCourse(c.get("db"), c.get("user"), c.req.param("id"));
  const sha = c.req.param("sha");
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new HttpError(400, "INVALID_REQUEST", "媒体 sha256 格式不合法");
  const asset = await c.get("db").prepare("SELECT path, mime, size FROM media_assets WHERE sha256 = ?1 AND status = 'ready' LIMIT 1")
    .bind(sha).first<{ path: string; mime: string; size: number }>();
  if (!asset || !isMediaPath(asset.path) || asset.path.startsWith("sealed/")) {
    throw new HttpError(404, "MEDIA_NOT_FOUND", "媒体不存在");
  }
  if (!c.env.CQ_CONTENT) throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_CONTENT R2 绑定未配置");
  const object = await c.env.CQ_CONTENT.get(`blob/${sha}`);
  if (!object || object.size !== asset.size) throw new HttpError(404, "MEDIA_NOT_FOUND", "媒体对象缺失");
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (await sha256Hex(bytes) !== sha) throw new HttpError(422, "E_HASH_MISMATCH", "媒体哈希不符");
  c.header("Content-Type", asset.mime);
  c.header("Cache-Control", "private, max-age=86400");
  return c.body(bytes);
});

function sameLicense(existing: Record<string, unknown>, value: z.infer<typeof uploadLicenseSchema>): boolean {
  return (existing.asset ?? null) === (value.asset ?? null) && (existing.pack ?? null) === (value.pack ?? null) && existing.license === value.license &&
    existing.author === value.author && existing.source === value.source && (existing.evidence ?? null) === (value.evidence ?? null);
}

editorRoutes.post("/media", async (c) => {
  const body = await parseBoundedJson(c, mediaRequestSchema, EDITOR_LIMITS.maxMediaRequestBytes);
  if (!isSafeEditorPath(body.name) || body.name.startsWith("media/") || body.name.startsWith("sounds/")) {
    throw new HttpError(400, "INVALID_REQUEST", "name 必须是不带 media/ 前缀的安全相对文件名");
  }
  const extension = extensionForMime(body.mime);
  if (!extension || mimeForPath(body.name) !== body.mime) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "MIME 与扩展名不在白名单或不一致");
  }
  if (!(LICENSE_NAMES as readonly string[]).includes(body.license.license) && !body.license.evidence) {
    throw new HttpError(400, "INVALID_REQUEST", "自定义许可必须提供可核验 evidence");
  }
  if (!c.env.CQ_CONTENT) throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_CONTENT R2 绑定未配置");
  const bytes = decodeBase64(body.bytesBase64);
  if (body.mime === "image/svg+xml" && !new TextDecoder().decode(bytes).trimStart().startsWith("<svg")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "SVG 内容缺少 <svg> 根元素");
  }
  if (bytes.byteLength === 0 || bytes.byteLength > EDITOR_LIMITS.maxMediaBytes) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", `媒体必须在 1–${EDITOR_LIMITS.maxMediaBytes} 字节之间`);
  }
  const db = c.get("db");
  const user = c.get("user");
  // 许可记录先提交：任何 R2 blob 都必须能追溯到已存在许可。
  const existingLicense = await db.prepare("SELECT * FROM asset_licenses WHERE asset = ?1 OR pack = ?2")
    .bind(body.license.asset ?? "", body.license.pack ?? "").first<Record<string, unknown>>();
  if (existingLicense && !sameLicense(existingLicense, body.license)) {
    throw new HttpError(409, "LICENSE_CONFLICT", "同一 asset/pack 已存在不同许可记录");
  }
  if (!existingLicense) {
    await db.prepare(`INSERT INTO asset_licenses
      (id, asset, pack, license, author, source, evidence, registered_at, registered_by)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)`)
      .bind(newId("lic"), body.license.asset ?? null, body.license.pack ?? null, body.license.license,
        body.license.author, body.license.source, body.license.evidence ?? null, nowIso(), user.id).run();
  }
  const sha256 = await sha256Hex(bytes);
  const path = `media/${sha256}.${extension}`;
  const mediaId = body.license.asset ?? sha256;
  const key = `blob/${sha256}`;
  const existing = await db.prepare("SELECT media_id, sha256, path, size, status FROM media_assets WHERE media_id = ?1")
    .bind(mediaId).first<{ media_id: string; sha256: string; path: string; size: number; status: string }>();
  if (existing && existing.sha256 !== sha256) throw new HttpError(409, "MEDIA_ID_CONFLICT", "同一 media-id 已绑定不同内容");
  if (existing?.status === "ready") {
    const object = await c.env.CQ_CONTENT.get(key);
    if (!object || object.size !== bytes.byteLength || await sha256Hex(new Uint8Array(await object.arrayBuffer())) !== sha256) {
      throw new HttpError(422, "E_HASH_MISMATCH", "去重媒体 blob 缺失或哈希不符");
    }
    return c.json({ mediaId, path: existing.path, sha256, size: existing.size });
  }
  const now = nowIso();
  if (existing) {
    await db.prepare("UPDATE media_assets SET status='pending', path=?2, mime=?3, size=?4, pack=?5 WHERE media_id=?1")
      .bind(mediaId, path, body.mime, bytes.byteLength, body.license.pack ?? null).run();
  } else {
    await db.prepare(`INSERT INTO media_assets (media_id, sha256, path, mime, size, pack, status, created_at)
      VALUES (?1,?2,?3,?4,?5,?6,'pending',?7)`)
      .bind(mediaId, sha256, path, body.mime, bytes.byteLength, body.license.pack ?? null, now).run();
  }
  try {
    const current = await c.env.CQ_CONTENT.get(key);
    if (current) {
      if (current.size !== bytes.byteLength || await sha256Hex(new Uint8Array(await current.arrayBuffer())) !== sha256) {
        throw new HttpError(422, "E_HASH_MISMATCH", "去重媒体 blob 哈希不符");
      }
    } else {
      await c.env.CQ_CONTENT.put(key, bytes, { httpMetadata: { contentType: body.mime }, customMetadata: { sha256 } });
    }
    const object = await c.env.CQ_CONTENT.get(key);
    if (!object || object.size !== bytes.byteLength || await sha256Hex(new Uint8Array(await object.arrayBuffer())) !== sha256) {
      throw new HttpError(422, "E_HASH_MISMATCH", "媒体写入后哈希不符");
    }
    await db.prepare("UPDATE media_assets SET status = 'ready' WHERE media_id = ?1").bind(mediaId).run();
  } catch (error) {
    await db.prepare("UPDATE media_assets SET status = 'failed' WHERE media_id = ?1").bind(mediaId).run().catch(() => undefined);
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "媒体写入失败，请稍后重试");
  }
  return c.json({ mediaId, path, sha256, size: bytes.byteLength }, 201);
});
