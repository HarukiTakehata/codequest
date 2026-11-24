import type { Env } from "../types";
import { HttpError } from "./http-error";

/**
 * 通用课程契约：只描述课程目录、详情与内容包，不假设剧本格式、文件布局或引擎实现。
 * 默认 provider 不提供课程；D1/R2 存储中的已发布课程由路由层合并下发。
 * main 发布线只提供 classic 按关课程；后续其它课程系统通过实现这些接口接入。
 */
export interface CourseSummary {
  id: string;
  slug: string;
  title: string;
  summary: string;
  langs: string[];
  difficulty: string;
  version: number;
  kind: "classic";
}

export interface CourseFile {
  content: string;
  contentType: string;
}

export interface CourseProvider {
  list(): Promise<CourseSummary[]>;
  get(id: string): Promise<CourseSummary | null>;
  pack(id: string): Promise<Record<string, string> | null>;
  file(id: string, path: string): Promise<CourseFile | null>;
}

export interface AdminCourseSummary extends CourseSummary {
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminCourseProvider {
  listAll(): Promise<AdminCourseSummary[]>;
  upload(pack: Record<string, string>): Promise<AdminCourseSummary>;
  setEnabled(id: string, enabled: boolean): Promise<AdminCourseSummary | null>;
}

export const COURSE_DISABLED_MESSAGE = "课程发布功能未启用";

class DisabledCourseProvider implements CourseProvider, AdminCourseProvider {
  async list(): Promise<CourseSummary[]> {
    return [];
  }

  async get(): Promise<CourseSummary | null> {
    return null;
  }

  async pack(): Promise<Record<string, string> | null> {
    return null;
  }

  async file(): Promise<CourseFile | null> {
    return null;
  }

  async listAll(): Promise<AdminCourseSummary[]> {
    return [];
  }

  async upload(): Promise<AdminCourseSummary> {
    throw new HttpError(501, "COURSES_DISABLED", COURSE_DISABLED_MESSAGE);
  }

  async setEnabled(): Promise<AdminCourseSummary | null> {
    throw new HttpError(501, "COURSES_DISABLED", COURSE_DISABLED_MESSAGE);
  }
}

const disabledCourseProvider = new DisabledCourseProvider();

export function getCourseProvider(_env: Env): CourseProvider {
  return disabledCourseProvider;
}

export function getAdminCourseProvider(_env: Env): AdminCourseProvider {
  return disabledCourseProvider;
}
