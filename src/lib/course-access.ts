import type { UserRole } from "../types";
import { normalizeClassName, normalizeClassList } from "./user";

export type CourseViewer = { role: UserRole; class_name?: string | null };

/**
 * 解析课程可见班级：
 * - NULL / 空字符串：全部班级可见；
 * - JSON 字符串数组：仅这些班级可见；
 * - 损坏数据按“任何班级都不可见”处理，避免误放开限制。
 */
export function parseVisibleClasses(raw: string | null | undefined): string[] | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return normalizeClassList(value.filter((item): item is string => typeof item === "string"));
  } catch {
    return [];
  }
}

export function serializeVisibleClasses(classes: readonly string[] | null): string | null {
  if (classes === null) return null;
  return JSON.stringify(normalizeClassList(classes));
}

/** 教师与管理员不受班级限制；学生必须属于课程可见班级之一。 */
export function canViewCourse(viewer: CourseViewer, visibleClasses: string | null | undefined): boolean {
  if (viewer.role !== "student") return true;
  const allowed = parseVisibleClasses(visibleClasses);
  if (allowed === null) return true;
  const className = normalizeClassName(viewer.class_name);
  return className !== null && allowed.includes(className);
}
