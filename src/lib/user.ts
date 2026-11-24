import type { UserRow } from "../types";

/**
 * 名单导入或旧数据可能把无法编码的姓名写成 `?????` / 替换字符。
 * 这类值没有任何可读信息，应视同“未设置显示名”，由界面回退到用户名。
 */
const PLACEHOLDER_DISPLAY_NAME = /^[?\uFF1F\uFFFD\s]+$/;
export const CLASS_NAME_MAX_LENGTH = 64;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function normalizeDisplayName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || PLACEHOLDER_DISPLAY_NAME.test(trimmed)) return null;
  return trimmed;
}

/** 班级名只做首尾空白归一化；空字符串视同未设置。 */
export function normalizeClassName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** 返回班级名的校验错误；合法时返回 null。 */
export function classNameError(value: string): string | null {
  if (value.length > CLASS_NAME_MAX_LENGTH) return `班级最多 ${CLASS_NAME_MAX_LENGTH} 个字符`;
  if (CONTROL_CHARACTERS.test(value)) return "班级包含非法控制字符";
  return null;
}

/** 去重并排序班级名；空值会被忽略。 */
export function normalizeClassList(values: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const normalized = normalizeClassName(value);
    if (normalized) unique.add(normalized);
  }
  return [...unique].sort((a, b) => a.localeCompare(b, "zh"));
}

export function publicUser(user: UserRow) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    display_name: normalizeDisplayName(user.display_name),
    class_name: user.class_name ?? null,
    role: user.role,
    status: user.status,
    must_change_password: user.must_change_password === 1,
    created_at: user.created_at,
    last_seen_at: user.last_seen_at,
  };
}
