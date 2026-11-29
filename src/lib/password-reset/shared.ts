import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../context";
import { emailSchema } from "../identity";
import type { MailMessage } from "../mail/transport";
import { recordAuthEvent, requestFingerprint } from "../session";

export const RESET_TTL_MINUTES = 30;
export const RESET_WINDOW_MS = 15 * 60 * 1000;
export const forgotPasswordSchema = z.object({
  email: emailSchema.refine((value): value is string => value !== null, "邮箱格式不正确"),
});
export const resetPasswordSchema = z.object({
  token: z.string().min(1).max(512),
  new_password: z.string().min(1).max(200),
});

/** Cloudflare 的 CF-Connecting-IP 不可由客户端伪造；不接受 X-Forwarded-For。 */
export function resetRequestIp(c: Context<AppEnv>): string | null {
  return c.req.header("CF-Connecting-IP")?.trim() || null;
}

export async function resetAudit(
  c: Context<AppEnv>, userId: string | null, identifier: string, eventType: string, ipHash: string | null,
): Promise<void> {
  await recordAuthEvent(c.get("db"), {
    userId, identifier, eventType, ipHash, userAgent: requestFingerprint(c).userAgent,
  });
}

function learnerBase(c: Context<AppEnv>, resolved?: string | null): string {
  const configured = resolved ?? c.env.LEARNER_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
      }
    } catch { /* 回退到请求 Origin。 */ }
  }
  const origin = c.req.header("Origin")?.trim();
  if (origin) {
    try {
      const url = new URL(origin);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch { /* 回退到 API 自身 Origin。 */ }
  }
  return new URL(c.req.url).origin;
}

export function passwordResetMessage(c: Context<AppEnv>, to: string, token: string, learnerUrl?: string | null): MailMessage {
  const link = `${learnerBase(c, learnerUrl)}/reset?token=${encodeURIComponent(token)}`;
  return {
    to,
    subject: "CodeQuest 密码重置 / Password reset",
    text: [
      "您好 / Hello，",
      "",
      "我们收到了您的 CodeQuest 密码重置请求。链接 30 分钟内有效，且只能使用一次。",
      "We received a CodeQuest password reset request. This link is valid for 30 minutes and can be used once.",
      "",
      link,
      "",
      "如非本人操作，请忽略此邮件，您的密码不会改变。",
      "If this was not you, ignore this email; your password will not be changed.",
    ].join("\n"),
  };
}
