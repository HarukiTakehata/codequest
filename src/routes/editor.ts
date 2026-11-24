import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context";
import type { Database } from "../db";
import { readCoursePack } from "../lib/course";
import { sha256Hex } from "../lib/crypto";
import { parseBody } from "../lib/http";
import { HttpError } from "../lib/http-error";
import { newId } from "../lib/ids";
import { nowIso } from "../lib/time";
import type { CourseRow, UserRow } from "../types";
import { requireStaff, requireUser } from "../middleware/identity";

export const editorRoutes = new Hono<AppEnv>();
editorRoutes.use("*", requireUser, requireStaff);

function canEdit(user: UserRow, row: Pick<CourseRow, "created_by">): boolean {
  return user.role === "admin" || row.created_by === user.id;
}

function courseSummary(row: CourseRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    version: String(row.version),
    updatedAt: row.updated_at,
    canEdit: true,
    // 上传成功即视为已发布；classic 没有独立的草稿/发布版本线。
    status: "published" as const,
    kind: "classic" as const,
  };
}

editorRoutes.get("/courses", async (c) => {
  const user = c.get("user");
  const rows = await c.get("db").prepare(
    "SELECT * FROM courses ORDER BY updated_at DESC, id DESC",
  ).all<CourseRow>();
  return c.json({
    courses: rows.results
      .filter((row) => canEdit(user, row))
      .map((row) => courseSummary(row)),
  });
});

async function editableCourse(db: Database, user: UserRow, id: string): Promise<CourseRow> {
  const row = await db.prepare("SELECT * FROM courses WHERE id = ?1").bind(id).first<CourseRow>();
  if (!row) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在");
  if (!canEdit(user, row)) throw new HttpError(403, "EDITOR_FORBIDDEN", "无权编辑该课程");
  return row;
}

/**
 * Permanently removes one classic course the caller created (or any course for admins).
 * Learner progress and the uploaded package go with it.
 */
editorRoutes.delete("/courses/:id", async (c) => {
  const user = c.get("user");
  const db = c.get("db");
  const row = await editableCourse(db, user, c.req.param("id"));
  if (user.role !== "admin" && row.created_by !== user.id) {
    throw new HttpError(403, "EDITOR_FORBIDDEN", "只有课程创建者或管理员可以删除课程");
  }
  const now = nowIso();
  const results = await db.batch([
    db.prepare(`INSERT INTO admin_audit_events
      (id, actor_id, actor_username, actor_email, action, target_type, target_id, metadata_json, created_at)
      SELECT ?1, ?2, ?3, ?4, 'course_deleted', 'course', ?5, ?6, ?7
      WHERE EXISTS (SELECT 1 FROM courses WHERE id = ?5)`)
      .bind(newId("adt"), user.id, user.username, user.email, row.id,
        JSON.stringify({ slug: row.slug, title: row.title, kind: "classic" }), now),
    db.prepare("DELETE FROM progress WHERE course_id = ?1").bind(row.id),
    db.prepare("DELETE FROM courses WHERE id = ?1").bind(row.id),
  ]);
  if (results[results.length - 1]!.changes !== 1) {
    throw new HttpError(409, "COURSE_DELETE_CONFLICT", "课程已被其他操作修改，请刷新后重试");
  }
  await Promise.allSettled([
    ...(c.env.CQ_CONTENT ? [c.env.CQ_CONTENT.delete(row.pack_key)] : []),
    ...(c.env.CQ_SEALED ? [c.env.CQ_SEALED.delete(row.pack_key)] : []),
  ]);
  return c.json({ deleted: true as const, courseId: row.id });
});

editorRoutes.get("/courses/:id", async (c) => {
  const user = c.get("user");
  const row = await editableCourse(c.get("db"), user, c.req.param("id"));
  const pack = await readCoursePack(c.env, row);
  // 密封判题永远不下发到浏览器，即使重新打开已发布的 classic 课程。
  const contentFiles = Object.fromEntries(Object.entries(pack).filter(([path]) => !path.startsWith("sealed/")));
  return c.json({
    course: courseSummary(row),
    project: null,
    contentFiles,
    media: [],
  });
});

/** 与 apps/editor/src/components/classic/ClassicMediaUploadDialog.tsx 的 JSON/base64 请求格式保持一致。 */
const MEDIA_MAX_BYTES = 2 * 1024 * 1024;
const MEDIA_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MEDIA_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const MEDIA_TYPES: Record<string, { mime: string; extension: string }> = {
  png: { mime: "image/png", extension: "png" },
  jpg: { mime: "image/jpeg", extension: "jpg" },
  jpeg: { mime: "image/jpeg", extension: "jpeg" },
  webp: { mime: "image/webp", extension: "webp" },
  svg: { mime: "image/svg+xml", extension: "svg" },
  gif: { mime: "image/gif", extension: "gif" },
  ogg: { mime: "audio/ogg", extension: "ogg" },
  mp3: { mime: "audio/mpeg", extension: "mp3" },
  wav: { mime: "audio/wav", extension: "wav" },
  woff2: { mime: "font/woff2", extension: "woff2" },
};

const mediaLicenseSchema = z.object({
  asset: z.string().max(200).optional(),
  pack: z.string().max(120).optional(),
  license: z.string().trim().min(1).max(120),
  author: z.string().trim().min(1).max(200),
  source: z.string().trim().min(1).max(1000),
  evidence: z.string().trim().max(2000).optional(),
}).strict();

const mediaUploadSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(1).max(120),
  bytesBase64: z.string().min(1),
  license: mediaLicenseSchema,
}).strict();

function mediaIdOf(candidate: string, name: string): string {
  const value = candidate || name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9._/-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!MEDIA_ID.test(value) || value.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new HttpError(400, "INVALID_ARGUMENT", "media-id 必须是安全的相对路径式标识");
  }
  return value;
}

/** 上传 classic 媒体到 CQ_CONTENT；内容寻址到 blob/<sha256>，同一字节重复上传不会产生新对象。 */
editorRoutes.post("/media", async (c) => {
  const body = await parseBody(c, mediaUploadSchema);
  const extension = body.name.split(".").at(-1)?.toLowerCase() ?? "";
  const type = MEDIA_TYPES[extension];
  if (!type || type.mime !== body.mime) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "媒体类型或扩展名不受支持");
  }
  const mediaId = mediaIdOf(body.license.asset ?? "", body.name);
  if (body.bytesBase64.length > Math.ceil(MEDIA_MAX_BYTES * 4 / 3) + 4) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "媒体文件不能超过 2 MiB");
  }
  if (!MEDIA_BASE64.test(body.bytesBase64) || body.bytesBase64.length % 4 !== 0) {
    throw new HttpError(400, "INVALID_ARGUMENT", "媒体内容必须是标准 base64");
  }
  let binary: string;
  try {
    binary = atob(body.bytesBase64);
  } catch {
    throw new HttpError(400, "INVALID_ARGUMENT", "媒体内容必须是标准 base64");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (bytes.byteLength === 0) throw new HttpError(400, "INVALID_ARGUMENT", "媒体文件不能为空");
  if (bytes.byteLength > MEDIA_MAX_BYTES) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "媒体文件不能超过 2 MiB");
  if (!c.env.CQ_CONTENT) {
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "媒体存储未配置（CQ_CONTENT 绑定缺失）");
  }

  const sha256 = await sha256Hex(bytes);
  const key = `blob/${sha256}`;
  try {
    await c.env.CQ_CONTENT.put(key, bytes, {
      httpMetadata: { contentType: body.mime },
      customMetadata: { media_id: mediaId, sha256, size: String(bytes.byteLength) },
    });
  } catch {
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "媒体写入失败，请稍后重试");
  }
  const directory = body.mime.startsWith("audio/") ? "sounds" : "media";
  return c.json({
    mediaId,
    path: `${directory}/${mediaId}.${extension}`,
    sha256,
    size: bytes.byteLength,
  }, 201);
});
