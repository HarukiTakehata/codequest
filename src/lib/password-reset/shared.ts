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

/**
 * 重置链接的基址永远来自部署配置或服务自身 origin，绝不读取请求的 Origin 头。
 * 相对 LEARNER_URL（例如 `/learn/`）按服务自身 origin 解析，避免 Host/Origin 伪造。
 */
function learnerBase(c: Context<AppEnv>, resolved?: string | null): string {
  const configured = resolved ?? c.env.LEARNER_URL?.trim();
  const requestUrl = new URL(c.req.url);
  if (configured) {
    try {
      const url = new URL(configured, requestUrl);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
      }
    } catch { /* 配置非法时回退到服务自身 origin。 */ }
  }
  // 未配置 LEARNER_URL 时学习端与 API 同源，使用服务自身 origin（不 fail closed，
  // 以免破坏同源部署与本地开发；不会信任任何客户端提供的 Origin）。
  return requestUrl.origin;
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
