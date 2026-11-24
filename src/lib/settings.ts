import { z } from "zod";
import type { Database, DbStatement } from "../db";
import { HttpError } from "./http-error";
import { newId } from "./ids";
import { nowIso } from "./time";
import type { UserRow } from "../types";

const CONTROL = /[\u0000-\u001f\u007f]/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Accept HTTP(S) or a same-origin absolute path, matching the admin link renderer. */
export function safeSettingsUrl(value: string): boolean {
  if (!value || CONTROL.test(value) || value.includes("\\")) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}

const urlSchema = z.string().trim().max(500).refine(
  (value) => value === "" || safeSettingsUrl(value), "链接必须是 HTTP(S) 或同源绝对路径",
);
const fromSchema = z.string().trim().max(254).refine((value) => {
  if (!value) return true;
  if (CONTROL.test(value)) return false;
  const address = /<([^<>]+)>$/.exec(value)?.[1] ?? value;
  return EMAIL.test(address);
}, "发件人必须是邮箱或「名称 <邮箱>」格式");

export const settingSchemas = {
  instance_name: z.string().trim().min(1).max(120),
  registration_enabled: z.boolean(),
  maintenance_mode: z.boolean(),
  download_link_ttl_hours: z.number().int().min(1).max(8760),
  editor_url: urlSchema,
  learner_url: urlSchema,
  smtp_host: z.string().trim().max(253).refine((value) => !value || !/[\s\u0000-\u001f\u007f]/.test(value), "SMTP 主机不能包含空白字符"),
  smtp_port: z.number().int().min(1).max(65535).refine((value) => value !== 25, "Cloudflare Workers 禁止出站 25 端口"),
  smtp_secure: z.enum(["tls", "starttls", "none"]),
  smtp_user: z.string().trim().max(200),
  smtp_password: z.string().max(300).refine((value) => !value.includes("\0"), "SMTP 密码不能包含 NUL"),
  smtp_from: fromSchema,
} as const;

export const settingsSchema = z.object(settingSchemas);
export const settingsPatchSchema = settingsSchema.partial().strict().refine(
  (patch) => Object.keys(patch).length > 0, "至少提供一个要修改的字段",
);
export type SiteSettings = z.infer<typeof settingsSchema>;
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;
export type PublicSiteSettings = Omit<SiteSettings, "smtp_password">;

export const DEFAULT_SETTINGS: SiteSettings = {
  instance_name: "CodeQuest",
  registration_enabled: false,
  maintenance_mode: false,
  download_link_ttl_hours: 24,
  editor_url: "/editor/",
  learner_url: "",
  smtp_host: "",
  smtp_port: 587,
  smtp_secure: "starttls",
  smtp_user: "",
  smtp_password: "",
  smtp_from: "",
};

/** Internal read includes the secret for server-side resolution; never send this object to a client. */
export async function readSettings(db: Database): Promise<SiteSettings> {
  const rows = (await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string | null }>()).results;
  const stored = new Map(rows.filter((row) => row.key in settingSchemas).map((row) => [row.key, row.value]));
  const raw: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, schema] of Object.entries(settingSchemas)) {
    if (!stored.has(key)) continue;
    const value = stored.get(key);
    const fallback = DEFAULT_SETTINGS[key as keyof SiteSettings];
    const input = typeof fallback === "boolean" ? value === "true"
      : typeof fallback === "number" ? Number(value) : value ?? "";
    const parsed = schema.safeParse(input);
    if (parsed.success) raw[key] = parsed.data;
  }
  // Setup predates settings; keep its instance name until the admin page saves an override.
  if (!stored.has("instance_name")) {
    const legacy = await db.prepare("SELECT v FROM instance_settings WHERE k = 'instance_name'").first<{ v: string | null }>();
    if (legacy?.v?.trim()) raw.instance_name = legacy.v.trim().slice(0, 120);
  }
  return raw as SiteSettings;
}

export function publicSettings(settings: SiteSettings): PublicSiteSettings {
  const { smtp_password: _secret, ...visible } = settings;
  return visible;
}

/** Validate, merge and atomically persist a patch; blank SMTP password means keep current. */
export async function writeSettings(db: Database, patch: SettingsPatch, user: UserRow): Promise<SiteSettings> {
  const parsed = settingsPatchSchema.safeParse(patch);
  if (!parsed.success) throw new HttpError(400, "INVALID_ARGUMENT", parsed.error.issues[0]?.message ?? "设置不合法");
  const current = await readSettings(db);
  const { smtp_password, ...visiblePatch } = parsed.data;
  const next = {
    ...current,
    ...visiblePatch,
    ...(smtp_password ? { smtp_password } : {}),
  };
  const valid = settingsSchema.safeParse(next);
  if (!valid.success) throw new HttpError(400, "INVALID_ARGUMENT", valid.error.issues[0]?.message ?? "设置不合法");
  const updated = valid.data;
  const fields = (Object.keys(updated) as Array<keyof SiteSettings>)
    .filter((key) => updated[key] !== current[key]);
  if (fields.length === 0) return current;

  const now = nowIso();
  const statements: DbStatement[] = fields.map((key) => {
    const value = updated[key];
    return db.prepare(`INSERT INTO settings (key, value, updated_at, updated_by)
      VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
        updated_by = excluded.updated_by`)
      .bind(key, typeof value === "string" ? value : JSON.stringify(value), now, user.id);
  });
  if (fields.includes("instance_name")) {
    statements.push(db.prepare("INSERT OR REPLACE INTO instance_settings (k, v) VALUES ('instance_name', ?1)")
      .bind(updated.instance_name));
  }
  statements.push(db.prepare(`INSERT INTO admin_audit_events
    (id, actor_id, actor_username, actor_email, action, target_type, target_id, metadata_json, created_at)
    VALUES (?1, ?2, ?3, ?4, 'settings_updated', 'settings', NULL, ?5, ?6)`)
    .bind(newId("adt"), user.id, user.username, user.email, JSON.stringify({ fields }), now));
  await db.batch(statements);
  return updated;
}
