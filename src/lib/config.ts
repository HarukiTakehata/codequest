import type { Env } from "../types";
import { parseSmtpConfig, type SmtpConfig } from "./mail/config";
import type { SiteSettings } from "./settings";

export type EnvLockKey = keyof SiteSettings;
export type EnvLocks = Record<EnvLockKey, string | null>;

/** Public metadata only: names are safe to show, values (especially SMTP_PASS) are not. */
export const ENV_NAMES = [
  "INSTANCE_NAME", "REGISTRATION_ENABLED", "DOWNLOAD_LINK_TTL_HOURS",
  "EDITOR_URL", "LEARNER_URL", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE",
  "SMTP_USER", "SMTP_PASS", "SMTP_FROM",
] as const;

/** 与 .dev.vars.example 以及常见示例值一致；生产环境必须显式替换。 */
const PLACEHOLDER_TOKEN_PEPPERS = new Set([
  "replace-with-a-long-random-secret",
  "replace-with-a-long-random-string",
  "change-me",
  "changeme",
  "test-pepper",
]);

/**
 * 生产环境缺少强 TOKEN_PEPPER 时 fail closed。
 * 只在生产环境生效，测试/开发环境仍可使用短 pepper。
 */
export function assertRuntimeConfig(env: Env): void {
  const environment = String(env.ENVIRONMENT ?? "").trim().toLowerCase();
  if (environment !== "production") return;
  const pepper = typeof env.TOKEN_PEPPER === "string" ? env.TOKEN_PEPPER : "";
  if (pepper.length < 32 || PLACEHOLDER_TOKEN_PEPPERS.has(pepper.trim().toLowerCase())) {
    throw new Error("TOKEN_PEPPER must be at least 32 characters and must not be a placeholder in production");
  }
}

function isSet(value: unknown): boolean {
  return value !== undefined && String(value).trim().length > 0;
}
function locked(value: unknown, name: string): string | null {
  return isSet(value) ? name : null;
}

/** A non-empty env value always wins and disables the matching admin control. */
export function envLocks(env: Env): EnvLocks {
  return {
    instance_name: locked(env.INSTANCE_NAME, "INSTANCE_NAME"),
    registration_enabled: locked(env.REGISTRATION_ENABLED, "REGISTRATION_ENABLED"),
    maintenance_mode: null,
    download_link_ttl_hours: locked(env.DOWNLOAD_LINK_TTL_HOURS, "DOWNLOAD_LINK_TTL_HOURS"),
    editor_url: locked(env.EDITOR_URL, "EDITOR_URL"),
    learner_url: locked(env.LEARNER_URL, "LEARNER_URL"),
    smtp_host: locked(env.SMTP_HOST, "SMTP_HOST"),
    smtp_port: locked(env.SMTP_PORT, "SMTP_PORT"),
    smtp_secure: locked(env.SMTP_SECURE, "SMTP_SECURE"),
    smtp_user: locked(env.SMTP_USER, "SMTP_USER"),
    // A whitespace-only password can still be a real credential; never trim it.
    smtp_password: typeof env.SMTP_PASS === "string" && env.SMTP_PASS.length > 0 ? "SMTP_PASS" : null,
    smtp_from: locked(env.SMTP_FROM, "SMTP_FROM"),
  };
}

function envString(value: string | undefined): string | undefined {
  return value?.trim() ? value.trim() : undefined;
}

export function resolveInstanceName(env: Env, settings: SiteSettings): string {
  return envString(env.INSTANCE_NAME) || settings.instance_name.trim() || "CodeQuest";
}

export function resolveRegistrationEnabled(env: Env, settings: SiteSettings): boolean {
  if (!isSet(env.REGISTRATION_ENABLED)) return settings.registration_enabled;
  return env.REGISTRATION_ENABLED === true || String(env.REGISTRATION_ENABLED).trim().toLowerCase() === "true";
}

export function resolveDownloadTtl(env: Env, settings: SiteSettings): number {
  if (!isSet(env.DOWNLOAD_LINK_TTL_HOURS)) return settings.download_link_ttl_hours;
  const value = Number(env.DOWNLOAD_LINK_TTL_HOURS);
  return Number.isInteger(value) && value >= 1 && value <= 8760 ? value : settings.download_link_ttl_hours;
}

export function resolveEditorUrl(env: Env, settings: SiteSettings): string {
  return envString(env.EDITOR_URL) || settings.editor_url.trim() || "/editor/";
}

export function resolveLearnerUrl(env: Env, settings: SiteSettings): string | null {
  return envString(env.LEARNER_URL) || settings.learner_url.trim() || null;
}

/** Resolve each SMTP field independently: env first, D1 second, then X1 validation. */
export function resolveMailer(env: Env, settings: SiteSettings): SmtpConfig | null {
  const rawPort = isSet(env.SMTP_PORT) ? env.SMTP_PORT : settings.smtp_port;
  return parseSmtpConfig({
    host: envString(env.SMTP_HOST) || settings.smtp_host,
    port: rawPort,
    secure: envString(env.SMTP_SECURE) || settings.smtp_secure,
    user: envString(env.SMTP_USER) || settings.smtp_user,
    password: env.SMTP_PASS?.length ? env.SMTP_PASS : settings.smtp_password,
    from: envString(env.SMTP_FROM) || settings.smtp_from,
  });
}
