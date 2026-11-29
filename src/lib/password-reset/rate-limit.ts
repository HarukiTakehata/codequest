import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { RESET_WINDOW_MS } from "./shared";

const EMAIL_LIMIT = 5;
const IP_LIMIT = 10;

/** D1 滑动窗口计数：所有有效请求（含不存在邮箱）都计入，避免枚举旁路。 */
export async function passwordResetAllowed(
  c: Context<AppEnv>, email: string, ipHash: string | null,
): Promise<boolean> {
  const cutoff = new Date(Date.now() - RESET_WINDOW_MS).toISOString();
  const db = c.get("db");
  const emailCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM user_auth_events
     WHERE identifier = ?1 AND event_type = 'password_reset_requested' AND created_at > ?2`,
  ).bind(email, cutoff).first<{ n: number }>();
  if ((emailCount?.n ?? 0) >= EMAIL_LIMIT) return false;
  if (!ipHash) return true;
  const ipCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM user_auth_events
     WHERE ip_hash = ?1 AND event_type = 'password_reset_requested' AND created_at > ?2`,
  ).bind(ipHash, cutoff).first<{ n: number }>();
  return (ipCount?.n ?? 0) < IP_LIMIT;
}
