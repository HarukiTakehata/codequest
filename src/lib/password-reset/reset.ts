import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { sha256Hex } from "../crypto";
import { HttpError } from "../http-error";
import { parseBody } from "../http";
import { hashPassword, validatePassword, verifyPassword } from "../password";
import { hashIp, requestFingerprint } from "../session";
import { nowIso } from "../time";
import type { UserRow } from "../../types";
import { resetPasswordSchema, resetRequestIp } from "./shared";

function invalidToken(): never {
  throw new HttpError(400, "INVALID_RESET_TOKEN", "重置链接无效、已过期或已使用");
}

export async function resetPassword(c: Context<AppEnv>): Promise<void> {
  const body = await parseBody(c, resetPasswordSchema);
  const tokenHash = await sha256Hex(body.token);
  const now = nowIso();
  const db = c.get("db");
  const user = await db.prepare(
    `SELECT u.* FROM password_resets r JOIN users u ON u.id = r.user_id
     WHERE r.token_hash = ?1 AND r.used_at IS NULL AND r.expires_at > ?2 AND u.status = 'active'`,
  ).bind(tokenHash, now).first<UserRow>();
  if (!user) invalidToken();
  const passwordError = validatePassword(body.new_password);
  if (passwordError) throw new HttpError(400, "INVALID_ARGUMENT", passwordError);
  if (await verifyPassword(body.new_password, user.password_hash)) {
    throw new HttpError(400, "INVALID_ARGUMENT", "新密码不能与旧密码相同");
  }
  const passwordHash = await hashPassword(body.new_password);
  const ipHash = await hashIp(c, resetRequestIp(c));
  const results = await db.batch([
    db.prepare(`UPDATE users SET password_hash = ?1, password_updated_at = ?2,
      must_change_password = 0, auth_version = auth_version + 1
      WHERE id = ?3 AND auth_version = ?4 AND status = 'active'
        AND EXISTS (SELECT 1 FROM password_resets
          WHERE token_hash = ?5 AND used_at IS NULL AND expires_at > ?6)`)
      .bind(passwordHash, now, user.id, user.auth_version, tokenHash, now),
    db.prepare(`UPDATE password_resets SET used_at = ?1
      WHERE token_hash = ?2 AND used_at IS NULL AND expires_at > ?3 AND changes() = 1`)
      .bind(now, tokenHash, now),
    db.prepare(`INSERT INTO user_auth_events
      (user_id, identifier, event_type, ip_hash, user_agent, created_at)
      SELECT ?1, ?2, 'password_reset', ?3, ?4, ?5 WHERE changes() = 1`)
      .bind(user.id, user.username, ipHash, requestFingerprint(c).userAgent, now),
    db.prepare(`UPDATE user_sessions SET revoked_at = ?1
      WHERE user_id = ?2 AND revoked_at IS NULL AND changes() = 1`)
      .bind(now, user.id),
  ]);
  if (results[0]!.changes !== 1) invalidToken();
}
