import { Hono, type Context } from "hono";
import type { AppEnv } from "../context";
import { ENV_NAMES, envLocks, resolveInstanceName, resolveMailer } from "../lib/config";
import { HttpError } from "../lib/http-error";
import { parseBody } from "../lib/http";
import { SmtpError, smtpErrorCode } from "../lib/mail/errors";
import {
  publicSettings, readSettings, settingsPatchSchema, writeSettings,
  type SettingsPatch,
} from "../lib/settings";
import { requireAdmin } from "../middleware/identity";

export const adminSettingsRoutes = new Hono<AppEnv>();
adminSettingsRoutes.use("*", requireAdmin);

async function settingsPayload(c: Context<AppEnv>) {
  const stored = await readSettings(c.get("db"));
  return {
    // D1 values are editable form state. Env values stay server-side; locks contain names only.
    settings: publicSettings(stored),
    locks: envLocks(c.env),
    secrets: { smtpPasswordSet: Boolean(c.env.SMTP_PASS?.length || stored.smtp_password) },
    envNames: ENV_NAMES,
  };
}

adminSettingsRoutes.get("/", async (c) => c.json(await settingsPayload(c)));

adminSettingsRoutes.put("/", async (c) => {
  const body = await parseBody(c, settingsPatchSchema);
  const locks = envLocks(c.env);
  const editable = Object.fromEntries(
    Object.entries(body).filter(([key]) => !locks[key as keyof typeof locks]),
  ) as SettingsPatch;
  await writeSettings(c.get("db"), editable, c.get("user"));
  return c.json(await settingsPayload(c));
});

adminSettingsRoutes.post("/test-mail", async (c) => {
  const user = c.get("user");
  if (!user.email) throw new HttpError(400, "ADMIN_EMAIL_REQUIRED", "当前管理员未设置邮箱，无法发送测试邮件");
  const settings = await readSettings(c.get("db"));
  let config;
  try {
    config = resolveMailer(c.env, settings);
  } catch (error) {
    if (error instanceof SmtpError) throw new HttpError(400, error.code, "SMTP 配置不完整或不合法");
    throw error;
  }
  if (!config) throw new HttpError(400, "SMTP_CONFIGURATION", "请先配置并保存 SMTP 发件信息");
  try {
    const transport = c.get("mailTransport") ?? (await import("../lib/mail/smtp")).createSmtpTransport(config);
    await transport.send({
      to: user.email,
      subject: "CodeQuest 测试邮件 / Test email",
      text: [
        `${resolveInstanceName(c.env, settings)} SMTP 测试邮件。`,
        "CodeQuest SMTP test message.",
        "If you received this email, the current mail configuration is working.",
      ].join("\n"),
    });
  } catch (error) {
    const code = smtpErrorCode(error);
    throw new HttpError(code === "SMTP_CONFIGURATION" ? 400 : 502, code, "测试邮件发送失败，请检查 SMTP 配置、凭据与服务状态");
  }
  return c.json({ ok: true });
});
