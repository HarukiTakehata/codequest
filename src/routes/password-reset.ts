import { Hono } from "hono";
import type { AppEnv } from "../context";
import { forgotPassword } from "../lib/password-reset/forgot";
import { resetPassword } from "../lib/password-reset/reset";

export const passwordResetRoutes = new Hono<AppEnv>();

passwordResetRoutes.post("/auth/forgot-password", async (c) => {
  await forgotPassword(c);
  return c.json({ ok: true });
});

passwordResetRoutes.post("/auth/reset-password", async (c) => {
  await resetPassword(c);
  return c.json({ ok: true });
});
