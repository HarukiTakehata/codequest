import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../apps/web/src/api";
import { ForgotPasswordPage, ResetPasswordPage } from "../../apps/web/src/components/Screens";
import { ProfilePanel } from "../../apps/web/src/components/ProfilePanel";
import { I18nProvider } from "../../apps/web/src/i18n/I18nProvider";
import { errorMessageKey } from "../../apps/web/src/i18n/errors";
import { getTranslator } from "@codequest/i18n";
import {
  isProtectedRoute, isPublicRoute, LEARNER_PATHS, locationForRoute, routeFromPath,
} from "../../apps/web/src/router";
import {
  validateEmail, validateNewPassword, validatePasswordChange,
} from "../../apps/web/src/password";
import { api } from "../../apps/web/src/api";
import type { User } from "../../apps/web/src/api";

const user: User = {
  id: "usr_recovery", username: "learner", email: "learner@example.test", display_name: null,
  role: "student", must_change_password: false,
};

function render(node: React.ReactElement, locale: "en" | "zh" = "en") {
  return renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale }, node));
}

describe("学习端密码找回路由与校验", () => {
  it("解析公开路由并保留重置 token 深链接", () => {
    expect(routeFromPath("/forgot")).toEqual({ name: "forgot" });
    expect(routeFromPath("/forgot/")).toEqual({ name: "forgot" });
    expect(routeFromPath("/reset")).toEqual({ name: "reset" });
    expect(routeFromPath("/reset", "?token=abc%20123")).toEqual({ name: "reset", token: "abc 123" });
    expect(locationForRoute({ name: "reset", token: "abc 123" })).toBe("/reset?token=abc%20123");
    expect(locationForRoute({ name: "forgot" })).toBe(LEARNER_PATHS.forgot);
    expect(isPublicRoute({ name: "forgot" })).toBe(true);
    expect(isPublicRoute({ name: "reset" })).toBe(true);
    expect(isPublicRoute({ name: "login" })).toBe(false);
    expect(isProtectedRoute({ name: "reset" })).toBe(false);
  });

  it("前端校验必填、长度、一致、新旧不同与邮箱格式", () => {
    expect(validatePasswordChange("", "new-password-1", "new-password-1")).toBe("password.error.currentRequired");
    expect(validatePasswordChange("old-password-1", "", "")).toBe("password.error.newRequired");
    expect(validatePasswordChange("old-password-1", "short", "short")).toBe("password.error.tooShort");
    expect(validatePasswordChange("old-password-1", "new-password-1", "other-password-1")).toBe("password.error.mismatch");
    expect(validatePasswordChange("old-password-1", "new-password-1", "new-password-1")).toBeNull();
    expect(validatePasswordChange("old-password-1", "old-password-1", "old-password-1")).toBe("password.error.sameAsCurrent");
    expect(validateNewPassword("new-password-1", "")).toBe("password.error.confirmRequired");
    expect(validateEmail(" ")).toBe("password.error.emailRequired");
    expect(validateEmail("not-an-email")).toBe("password.error.emailInvalid");
    expect(validateEmail(" learner@example.test ")).toBeNull();
  });

  it("服务端错误码映射为可读文案，令牌错误不回显原值", () => {
    expect(errorMessageKey(new ApiError(400, "INVALID_RESET_TOKEN", "token secret"))).toBe("errors.invalidResetToken");
    expect(errorMessageKey(new ApiError(401, "CURRENT_PASSWORD_INCORRECT", "wrong"))).toBe("errors.currentPassword");
    expect(errorMessageKey(new ApiError(429, "RATE_LIMITED", "slow"))).toBe("errors.rateLimited");
    const en = getTranslator("en");
    expect(en("errors.invalidResetToken")).not.toContain("token secret");
    expect(en("forgot.sent")).toMatch(/If an account exists/);
  });

  it("找回与重置页有 label、统一提示和 role=alert，中文文案齐全", () => {
    const forgot = render(createElement(ForgotPasswordPage, { onBack: () => undefined }));
    expect(forgot).toContain('id="forgot-email"');
    expect(forgot).toContain("Forgot your password?");
    const reset = render(createElement(ResetPasswordPage, { token: undefined, onBack: () => undefined, onDone: () => undefined }));
    expect(reset).toContain('id="reset-new-password"');
    expect(reset).toContain('role="alert"');
    expect(reset).toContain("This reset link is incomplete or invalid");
    const zh = render(createElement(ForgotPasswordPage, { onBack: () => undefined }), "zh");
    expect(zh).toContain("忘记密码？");
    expect(getTranslator("zh")("forgot.sent")).toContain("如果账号存在，重置邮件已发送");
  });

  it("个人资料面板包含三格密码表单与安全提示", () => {
    const html = render(createElement(ProfilePanel, {
      user, onClose: () => undefined, onUpdated: () => undefined, onPasswordChanged: () => undefined,
    }));
    for (const id of ["profile-current-password", "profile-new-password", "profile-confirm-password"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('type="password"');
    expect(html).toContain("All active sessions will be signed out");
    expect(html).toContain('aria-labelledby="profile-password-title"');
  });

  it("找回与重置请求只把 token 放在请求体中", async () => {
    const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
      requests.push({ path, body: JSON.parse(String(options.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      expect(await api.forgotPassword("learner@example.test")).toEqual({ ok: true });
      expect(await api.resetPassword("secret-token", "new-password-1")).toEqual({ ok: true });
      expect(requests).toEqual([
        { path: "/api/v1/auth/forgot-password", body: { email: "learner@example.test" } },
        { path: "/api/v1/auth/reset-password", body: { token: "secret-token", new_password: "new-password-1" } },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
