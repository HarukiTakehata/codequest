import type { Env } from "../../types";
import { SmtpError } from "./errors";

export type SmtpSecure = "tls" | "starttls" | "none";
export interface SmtpConfig {
  host: string;
  port: number;
  secure: SmtpSecure;
  user?: string;
  password?: string;
  from: string;
}

export interface SmtpConfigInput {
  host?: string;
  port?: string | number;
  secure?: string;
  user?: string;
  password?: string;
  from?: string;
}

/** Validate an already-resolved config. Resolution (env before D1) lives in lib/config. */
export function parseSmtpConfig(input: SmtpConfigInput): SmtpConfig | null {
  const host = input.host?.trim();
  const from = input.from?.trim();
  if (!host || !from) return null;
  if (!/^[^\s\x00-\x1f]+$/.test(host)) throw new SmtpError("SMTP_CONFIGURATION");

  const rawPort = input.port?.toString().trim();
  const port = rawPort ? Number(rawPort) : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65_535 || port === 25) {
    // Cloudflare Workers 屏蔽出站 25；生产使用 465/587，none 仅限显式本地中继。
    throw new SmtpError("SMTP_CONFIGURATION");
  }
  const rawSecure = input.secure?.trim().toLowerCase();
  if (rawSecure && rawSecure !== "tls" && rawSecure !== "starttls" && rawSecure !== "none") {
    throw new SmtpError("SMTP_CONFIGURATION");
  }
  const secure = (rawSecure || (port === 465 ? "tls" : "starttls")) as SmtpSecure;
  const user = input.user?.trim() || undefined;
  // 密码可能合法地以空格开头/结尾，不能 trim。
  const password = input.password?.length ? input.password : undefined;
  if (Boolean(user) !== Boolean(password)) throw new SmtpError("SMTP_CONFIGURATION");
  return { host, port, secure, user, password, from };
}

/** Backwards-compatible env-only helper for X1 callers and tests. */
export function readSmtpConfig(env: Env): SmtpConfig | null {
  return parseSmtpConfig({
    host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE,
    user: env.SMTP_USER, password: env.SMTP_PASS, from: env.SMTP_FROM,
  });
}
