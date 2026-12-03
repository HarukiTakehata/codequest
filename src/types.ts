export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  /** 公开壳/运行时工件（c2w wasm 等不可变资产），不含课程内容。 */
  CQ_SHELL?: R2Bucket;
  /** 鉴权课程内容：manifest、content blob、编辑器 draft/media。 */
  CQ_CONTENT?: R2Bucket;
  /** 无客户端读路由的密封判题数据，仅服务端判题读取。 */
  CQ_SEALED?: R2Bucket;
  TOKEN_PEPPER: string;
  ENVIRONMENT?: string;
  AUTH_MODE?: "session";
  REGISTRATION_ENABLED?: string | boolean;
  /** Optional deployment overrides; the admin settings page reports locks, never values. */
  INSTANCE_NAME?: string;
  DOWNLOAD_LINK_TTL_HOURS?: string | number;
  /**
   * 可选：会话 Cookie 的 Domain。部署到 admin./editor. 这类独立子域时设为父域
   * （例如 `.example.com`），让编辑器能复用管理面板的管理员会话。
   */
  SESSION_COOKIE_DOMAIN?: string;
  /** 独立管理面板与编辑器的跳转地址；未配置时管理 API 返回 null。 */
  EDITOR_URL?: string;
  LEARNER_URL?: string;
  /** Workers SMTP；密码原样读取，不做 trim。未完整配置时忘记密码不创建 token。 */
  SMTP_HOST?: string;
  SMTP_PORT?: string | number;
  SMTP_SECURE?: "tls" | "starttls" | "none";
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string;
  /** 学习端管理入口；未配置时 setup/status 返回 /admin/。 */
  ADMIN_URL?: string;
}

export type UserRole = "student" | "teacher" | "admin";

export interface UserRow {
  id: string;
  username: string;
  email: string | null;
  display_name: string | null;
  /** 学生所属班级；教师/管理员可为空且不参与课程可见性。 */
  class_name: string | null;
  role: UserRole;
  status: "active" | "disabled";
  password_hash: string | null;
  password_updated_at: string | null;
  must_change_password: number;
  auth_version: number;
  last_seen_at: string | null;
  created_at: string;
}

export interface CourseRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  langs: string;
  difficulty: string;
  entry: string;
  version: number;
  pack_json: string | null;
  pack_key: string;
  bytes: number;
  sha256: string;
  enabled: number;
  /** NULL 表示全部班级可见；JSON 字符串数组表示仅这些班级可见。 */
  visible_classes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
