import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { randomSecret, sha256Hex } from "../crypto";
import { parseBody } from "../http";
import { newId } from "../ids";
import { resolveLearnerUrl, resolveMailer } from "../config";
import { readSettings, type SiteSettings } from "../settings";
import { smtpErrorCode } from "../mail/errors";
import type { MailTransport } from "../mail/transport";
import { hashIp } from "../session";
import { nowIso } from "../time";
import type { UserRow } from "../../types";
import { passwordResetAllowed } from "./rate-limit";
import {
  forgotPasswordSchema, passwordResetMessage, RESET_TTL_MINUTES, resetAudit, resetRequestIp,
} from "./shared";

async function configuredTransport(c: Context<AppEnv>, settings: SiteSettings): Promise<MailTransport | null> {
  if (c.get("mailTransport")) return c.get("mailTransport");
  try {
    const config = resolveMailer(c.env, settings);
    if (!config) return null;
    // Node 测试不加载 Workers 专属模块；生产仅在完整配置后加载。
    const { createSmtpTransport } = await import("../mail/smtp");
    return createSmtpTransport(config);
  } catch { return null; }
}

export async function forgotPassword(c: Context<AppEnv>): Promise<void> {
  const body = await parseBody(c, forgotPasswordSchema);
  const email = body.email;
  const ipHash = await hashIp(c, resetRequestIp(c));
  const allowed = await passwordResetAllowed(c, email, ipHash);
  await resetAudit(c, null, email, "password_reset_requested", ipHash);
  if (!allowed) return;

  const db = c.get("db");
  const user = await db.prepare("SELECT * FROM users WHERE email = ?1 AND status = 'active'")
    .bind(email).first<UserRow>();
  // 存在/不存在账号都走同样的配置与传输层准备路径，避免提前 return 形成时间差。
  const settings = await readSettings(db);
  const transport = await configuredTransport(c, settings);
  if (!user) return;
  if (!transport) {
    await resetAudit(c, user.id, email, "mail_not_configured", ipHash);
    console.warn(JSON.stringify({ level: "warn", event: "MAIL_NOT_CONFIGURED" }));
    return;
  }

  const token = randomSecret(32);
  const tokenHash = await sha256Hex(token);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000).toISOString();
  const resetId = newId("rst");
  await db.batch([
    db.prepare("UPDATE password_resets SET used_at = ?1 WHERE user_id = ?2 AND used_at IS NULL")
      .bind(now, user.id),
    db.prepare(`INSERT INTO password_resets
      (id, user_id, token_hash, expires_at, used_at, created_at, request_ip)
      VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6)`)
      .bind(resetId, user.id, tokenHash, expiresAt, now, ipHash),
  ]);
  const message = passwordResetMessage(c, email, token, resolveLearnerUrl(c.env, settings));
  // 发信放到 waitUntil：HTTP 响应不再等待 SMTP，缩小“存在/不存在邮箱”的响应时间差；
  // 失败时仍在后台立即作废 token 并写审计。
  const deliver = async (): Promise<void> => {
    try {
      await transport.send(message);
      await resetAudit(c, user.id, email, "password_reset_sent", ipHash);
    } catch (error) {
      await db.prepare("UPDATE password_resets SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL")
        .bind(nowIso(), resetId).run();
      await resetAudit(c, user.id, email, "password_reset_mail_failed", ipHash);
      console.error(JSON.stringify({ level: "error", event: "PASSWORD_RESET_MAIL_FAILED", code: smtpErrorCode(error) }));
    }
  };
  try {
    c.executionCtx.waitUntil(deliver());
  } catch {
    // 非 Workers 运行时（单元测试/本地调用）没有 ExecutionContext，退化为同步等待。
    await deliver();
  }
}
