import type { MessageKey } from "./i18n";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

/** Mirrors the server password rules; the server remains authoritative. */
export function validateNewPassword(newPassword: string, confirmPassword: string): MessageKey | null {
  if (!newPassword) return "password.error.newRequired";
  if (newPassword.length < MIN_PASSWORD_LENGTH) return "password.error.tooShort";
  if (newPassword.length > MAX_PASSWORD_LENGTH) return "password.error.tooLong";
  if (!confirmPassword) return "password.error.confirmRequired";
  if (newPassword !== confirmPassword) return "password.error.mismatch";
  return null;
}

export function validatePasswordChange(
  currentPassword: string, newPassword: string, confirmPassword: string,
): MessageKey | null {
  if (!currentPassword) return "password.error.currentRequired";
  const newPasswordError = validateNewPassword(newPassword, confirmPassword);
  if (newPasswordError) return newPasswordError;
  if (newPassword === currentPassword) return "password.error.sameAsCurrent";
  return null;
}

export function validateEmail(value: string): MessageKey | null {
  const email = value.trim();
  if (!email) return "password.error.emailRequired";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "password.error.emailInvalid";
  return null;
}
