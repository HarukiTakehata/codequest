/**
 * Typed client for `/api/v1/editor/*`.
 *
 * The Worker contract is authoritative: requests wrap the authored bundle as
 * `{ files: bundle }`; validate responses expose both `issues/stats` and the
 * legacy `diagnostics/summary` aliases. No dependency outside the editor app.
 */
import type { EditorBundle, ProjectJson, ValidationIssue } from "./model/types";

export const EDITOR_API_BASE = "/api/v1/editor";

export type EditorErrorCode =
  | "NETWORK_ERROR" | "TIMEOUT" | "ABORTED" | "INVALID_REQUEST"
  | "EDITOR_UNAUTHORIZED" | "EDITOR_FORBIDDEN" | "SCHEMA_VERSION_UNSUPPORTED"
  | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "VALIDATION_FAILED"
  | "E_PATH_UNSAFE" | "E_LICENSE_MISSING" | "E_MEDIA_NOT_FOUND" | "E_HASH_MISMATCH"
  | "RATE_LIMITED" | "STORAGE_UNAVAILABLE" | "COURSE_CONTENT_UNAVAILABLE"
  | "COURSE_NOT_FOUND" | "VERSION_CONFLICT" | "LICENSE_CONFLICT"
  | "MEDIA_ID_CONFLICT" | "INTERNAL_ERROR" | (string & {});

export class EditorApiError extends Error {
  readonly code: EditorErrorCode;
  readonly status: number;
  readonly requestId?: string;

  constructor(code: EditorErrorCode, message: string, status = 0, requestId?: string) {
    super(message);
    this.name = "EditorApiError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

export interface ApiRequestOptions {
  /** Caller cancellation (dialog close, navigation, …). */
  signal?: AbortSignal;
  /** Wall-clock timeout in milliseconds; defaults to 20s. */
  timeoutMs?: number;
}

export interface ValidationStats {
  errors: number;
  warnings: number;
  files: number;
  blocks: number;
}

export interface ValidationResponse {
  ok: boolean;
  issues: ValidationIssue[];
  stats: ValidationStats;
  /** Server aliases kept for parity with older callers. */
  diagnostics?: ValidationIssue[];
  summary?: ValidationStats;
}

export interface ArtifactFile {
  path: string;
  sha256: string;
  size: number;
  mime: string;
  layer: "content";
}

export interface ArtifactManifest {
  schema: string;
  course: { id: string; slug: string; title: string; langs: string[]; difficulty: string };
  version: string;
  shellVersion: string;
  entry: { mapId: string; spawn: { x: number; y: number }; spawnDirection?: "up" | "down" | "left" | "right" };
  files: ArtifactFile[];
  sealed: { judgesSha256: string; hiddenCaseCount: number };
  licenses: Array<{ asset: string; license: string; source: string }>;
  build: { tool: string; toolVersion: string; reproducible: boolean };
}

export interface MediaPlanItem {
  mediaId: string;
  path: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface BuildResponse {
  artifact: ArtifactManifest;
  generatedFiles: Record<string, string>;
  mediaPlan: MediaPlanItem[];
  warnings: ValidationIssue[];
}

export interface PublishRequest {
  courseId: string;
  version: string;
  files: EditorBundle;
  options?: { replaceDraft?: boolean };
}

export interface PublishResponse {
  courseId: string;
  version: string;
  artifactSha256: string;
  publishedAt: string;
}

export type CourseKind = "rpgjs" | "classic";

export interface CourseSummary {
  id: string;
  slug: string;
  title: string;
  version: string;
  updatedAt: string;
  canEdit: boolean;
  status: "published" | "draft";
  /** Server-derived course format; older responses may omit it. */
  kind?: CourseKind;
}

export interface CourseListResponse {
  courses: CourseSummary[];
}

export interface DeleteCourseResponse {
  deleted: true;
  courseId: string;
}

export interface CourseMedia {
  mediaId: string;
  path: string;
  mime: string;
  size: number;
  sha256: string;
}

/** Sealed judges are never returned by the server and never requested here. */
export interface CourseDetailResponse {
  course: CourseSummary;
  project: ProjectJson | null;
  contentFiles: Record<string, string>;
  media: CourseMedia[];
}

export interface MediaLicenseInput {
  /** Stable media-id; path-style ids with `/` are valid (not an entity id). */
  asset?: string;
  pack?: string;
  license: string;
  author: string;
  source: string;
  evidence?: string;
}

export interface MediaUploadRequest {
  name: string;
  mime: string;
  bytesBase64: string;
  license: MediaLicenseInput;
}

export interface MediaUploadResponse {
  mediaId: string;
  path: string;
  sha256: string;
  size: number;
}

export interface EditorSchemaResponse {
  editorSchema: 1;
  schemaVersion: string;
  blocks: Array<{ type: string; label: string; fields: Array<{ name: string; kind: string; required: boolean; enum?: string[] }> }>;
  databaseTypes: string[];
  limits: Record<string, number>;
  errorCodes: string[];
}

const STATUS_CODES: Record<number, EditorErrorCode> = {
  400: "INVALID_REQUEST",
  401: "EDITOR_UNAUTHORIZED",
  403: "EDITOR_FORBIDDEN",
  404: "COURSE_NOT_FOUND",
  409: "VERSION_CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  422: "VALIDATION_FAILED",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  503: "STORAGE_UNAVAILABLE",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function errorFromPayload(payload: unknown, status: number): EditorApiError {
  const envelope = asRecord(payload);
  const error = asRecord(envelope?.error);
  const code = typeof error?.code === "string" && error.code ? error.code : STATUS_CODES[status] ?? "INTERNAL_ERROR";
  const message = typeof error?.message === "string" && error.message ? error.message : `请求失败（HTTP ${status}）`;
  const requestId = typeof error?.request_id === "string" ? error.request_id : undefined;
  return new EditorApiError(code, message, status, requestId);
}

/** Human-facing Chinese guidance; keeps the machine code available on the error. */
export function describeEditorError(error: unknown): string {
  if (!(error instanceof EditorApiError)) return error instanceof Error ? error.message : "未知错误，请稍后重试。";
  switch (error.code) {
    case "NETWORK_ERROR": return "网络不可用：无法连接编辑服务。请检查网络后重试。";
    case "TIMEOUT": return "请求超时：服务端响应过慢，请稍后重试。";
    case "ABORTED": return "操作已取消。";
    case "EDITOR_UNAUTHORIZED": return "尚未登录或会话已过期：请重新登录教师/管理员账号后重试。";
    case "EDITOR_FORBIDDEN": return "没有编辑权限：只有课程创建者或管理员可以编辑与发布。";
    case "STORAGE_UNAVAILABLE": return "发布存储未配置（R2 绑定缺失）：请联系管理员配置 CQ_CONTENT 后重试。";
    case "COURSE_CONTENT_UNAVAILABLE": return "课程内容对象缺失：请确认该课程的版本与草稿数据完整。";
    case "VERSION_CONFLICT": return "版本号已被占用：请换一个版本号后重试。";
    case "LICENSE_CONFLICT": return "同一素材或素材包已有不同许可登记：请先核对许可信息。";
    case "MEDIA_ID_CONFLICT": return "该 media-id 已绑定其他内容：请换一个 media-id 后重试。";
    case "RATE_LIMITED": return "操作过于频繁：请稍等片刻再重试。";
    case "PAYLOAD_TOO_LARGE": return "工程或媒体超过服务端体积限制：请拆分文件、压缩素材后重试。";
    case "UNSUPPORTED_MEDIA_TYPE": return "媒体类型或扩展名不受支持：请使用 PNG/JPEG/WebP/SVG/GIF/OGG/MP3/WAV/WOFF2。";
    case "E_PATH_UNSAFE": return "工程路径不合法：请使用小写 ASCII 相对路径，不要包含 .. 或绝对路径。";
    case "E_LICENSE_MISSING": return "素材缺少许可登记：请先登记作者、来源与许可，再重新发布。";
    case "E_MEDIA_NOT_FOUND": return "引用的媒体不存在：请重新上传素材或改用素材库中的 media-id。";
    case "E_HASH_MISMATCH": return "媒体哈希不匹配：请重新上传该文件。";
    case "SCHEMA_VERSION_UNSUPPORTED": return "工程 schema 版本不受支持：请升级编辑器或按迁移说明转换工程。";
    case "COURSE_NOT_FOUND": return "课程不存在：请从课程列表重新选择。";
    case "VALIDATION_FAILED": return error.message || "课程校验未通过：请在问题面板修正错误后重试。";
    default: return error.message || `发布失败（${error.code}），请稍后重试。`;
  }
}

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
  options: ApiRequestOptions = {},
): Promise<T> {
  const { signal, timeoutMs = 20_000 } = options;
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(`${EDITOR_API_BASE}${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try { payload = JSON.parse(text) as unknown; }
      catch { payload = null; }
    }
    if (!response.ok) throw errorFromPayload(payload, response.status);
    if (payload === null) throw new EditorApiError("INVALID_REQUEST", "服务端返回了空响应或非法 JSON。", response.status);
    return payload as T;
  } catch (error) {
    if (error instanceof EditorApiError) throw error;
    if (controller.signal.aborted) {
      throw new EditorApiError(timedOut ? "TIMEOUT" : "ABORTED", timedOut ? "请求超时" : "请求已取消");
    }
    throw new EditorApiError("NETWORK_ERROR", "无法连接编辑服务");
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export const editorApi = {
  schema: (options?: ApiRequestOptions) => request<EditorSchemaResponse>("/schema", {}, options),

  validate: (bundle: EditorBundle, options?: ApiRequestOptions) =>
    request<ValidationResponse>("/validate", { method: "POST", body: { files: bundle } }, options),

  build: (bundle: EditorBundle, options?: ApiRequestOptions) =>
    request<BuildResponse>("/build", { method: "POST", body: { files: bundle } }, options),

  publish: (input: PublishRequest, options?: ApiRequestOptions) =>
    request<PublishResponse>("/publish", { method: "POST", body: input }, options),

  courses: (options?: ApiRequestOptions) => request<CourseListResponse>("/courses", {}, options),

  course: (courseId: string, options?: ApiRequestOptions) =>
    request<CourseDetailResponse>(`/courses/${encodeURIComponent(courseId)}`, {}, options),

  deleteCourse: (courseId: string, options?: ApiRequestOptions) =>
    request<DeleteCourseResponse>(`/courses/${encodeURIComponent(courseId)}`, { method: "DELETE" }, options),

  uploadMedia: (input: MediaUploadRequest, options?: ApiRequestOptions) =>
    request<MediaUploadResponse>("/media", { method: "POST", body: input }, options),
};

/** Normalized shape for callers that want one place to read validate results. */
export function normalizeValidation(response: ValidationResponse): { ok: boolean; issues: ValidationIssue[]; stats: ValidationStats } {
  return {
    ok: response.ok,
    issues: Array.isArray(response.issues) ? response.issues : response.diagnostics ?? [],
    stats: response.stats ?? response.summary ?? { errors: 0, warnings: 0, files: 0, blocks: 0 },
  };
}

export const ADMIN_COURSES_PATH = "/api/v1/admin/courses";

/**
 * Classic packs use the admin raw-pack endpoint, not `/editor/publish` (RPGJS-only).
 * The server validates the pack, splits sealed judges and switches the version pointer.
 */
export async function publishClassicPack(
  pack: Record<string, string>, options: ApiRequestOptions = {},
): Promise<{ course: { id: string; slug: string; title: string; version: number } }> {
  let response: Response;
  try {
    response = await fetch(ADMIN_COURSES_PATH, {
      method: "POST", credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ pack }), signal: options.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new EditorApiError("ABORTED", "请求已取消");
    throw new EditorApiError("NETWORK_ERROR", "无法连接发布服务");
  }
  const text = await response.text();
  let payload: unknown = null;
  try { payload = text ? JSON.parse(text) as unknown : null; } catch { payload = null; }
  if (!response.ok) throw errorFromPayload(payload, response.status);
  if (!payload || typeof payload !== "object" || !("course" in payload)) {
    throw new EditorApiError("INVALID_REQUEST", "服务端未返回课程信息。", response.status);
  }
  return payload as { course: { id: string; slug: string; title: string; version: number } };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}
