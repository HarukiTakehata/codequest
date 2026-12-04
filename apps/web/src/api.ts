import type { InspectorRuntimeCheck } from "@codequest/runtime-shell/src/container-inspector-protocol";
import type { ClassicGuideTarget } from "../../../src/lib/classic/format";

export interface ApiErrorShape { code: string; message: string }
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
  });
  if (!response.ok) {
    let body: { error?: ApiErrorShape } = {};
    try { body = await response.json() as { error?: ApiErrorShape }; } catch { /* ignore */ }
    throw new ApiError(response.status, body.error?.code ?? "UNKNOWN", body.error?.message ?? response.statusText);
  }
  if (response.headers.get("Content-Type")?.includes("json")) return await response.json() as T;
  return await response.text() as T;
}

export interface User {
  id: string;
  username: string;
  email: string | null;
  display_name: string | null;
  role: "student" | "teacher" | "admin";
  must_change_password: boolean;
  created_at?: string;
  last_seen_at?: string | null;
}

export interface SetupStatus {
  needs_setup: boolean;
  instance_name?: string | null;
  admin_url?: string | null;
}

export interface CourseInfo {
  id: string; slug: string; title: string; summary: string;
  langs: string[]; difficulty: string; version: number;
  kind?: "rpgjs" | "classic";
  /** Classic only: replace the learner code editor with the c2w terminal. */
  c2wMode?: boolean;
}

export type CoursePack = Record<string, string>;
export type Progress = Record<string, unknown>;

export const api = {
  setupStatus: () => request<SetupStatus>("/api/v1/setup/status"),
  setup: (instance_name: string, admin: { username: string; email?: string | null; display_name?: string; password: string }) =>
    request<{ user: User; instance_name: string }>("/api/v1/setup", {
      method: "POST", body: JSON.stringify({ instance_name, admin }),
    }),
  login: (identifier: string, password: string) =>
    request<{ user: User }>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ identifier, password }) }),
  logout: () => request<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" }),
  me: () => request<{ user: User }>("/api/v1/me"),
  updateProfile: (display_name: string | null) =>
    request<{ user: User }>("/api/v1/me", {
      method: "PATCH", body: JSON.stringify({ display_name }),
    }),
  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean }>("/api/v1/auth/password", {
      method: "POST", body: JSON.stringify({ current_password, new_password }),
    }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean }>("/api/v1/auth/forgot-password", {
      method: "POST", body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, new_password: string) =>
    request<{ ok: boolean }>("/api/v1/auth/reset-password", {
      method: "POST", body: JSON.stringify({ token, new_password }),
    }),
  courses: () => request<{ courses: CourseInfo[] }>("/api/v1/courses"),
  pack: (id: string) => request<{ pack: CoursePack }>(`/api/v1/courses/${id}/pack`),
  progress: (id: string) => request<{ progress: Progress }>(`/api/v1/progress/${id}`),
  saveProgress: (id: string, progress: Progress) =>
    request<{ progress: Progress }>(`/api/v1/progress/${id}`, {
      method: "PUT", body: JSON.stringify(progress),
    }),
};

export interface FreeTestCase {
  id: string;
  name: string;
  stdin: string;
  expected: string;
  mode: "exact" | "eol" | "ws" | "regex-line" | "numeric-tol";
}
export interface FreeformDraft {
  lang: string;
  code: string;
  stdin: string;
  testcases: FreeTestCase[];
  updated_at?: string;
}

export const freeform = {
  list: () => request<{ drafts: Record<string, FreeformDraft>; templates: Record<string, string> }>("/api/v1/freeform"),
  get: (lang: string) => request<{ draft: FreeformDraft }>(`/api/v1/freeform/${lang}`),
  save: (lang: string, draft: Omit<FreeformDraft, "lang" | "updated_at">) =>
    request<{ draft: FreeformDraft }>(`/api/v1/freeform/${lang}`, {
      method: "PUT", body: JSON.stringify(draft),
    }),
};

export type ClassicLevelStatus = "locked" | "in_progress" | "awaiting_outro" | "completed";
export interface ClassicLevelSummary {
  id: string; chapterId: string; order: number; title: string; summary?: string; objective: string;
  estimatedMinutes?: number; lang?: string; rewardPoints: number; status: ClassicLevelStatus;
  attemptCount: number; bestScore?: number; passedAt?: string; completionId?: string;
  introDialogueId?: string; outroDialogueId?: string; unlockReason?: "previous_level" | "condition";
}
export interface ClassicOutline {
  course: CourseInfo & { kind: "classic" };
  chapters: Array<{ id: string; title: string; summary?: string; levelIds: string[]; completed: number; total: number }>;
  levels: ClassicLevelSummary[];
  progress: { revision: number; currentLevelId?: string; completed: number; total: number; points: number; variables: Record<string, unknown> };
}
export interface ClassicDialogueNode {
  id: string; type: "line" | "choice" | "branch" | "set" | "end";
  speakerId?: string; text?: string; voiceMediaId?: string; next?: string; prompt?: string;
  guide?: { target: ClassicGuideTarget; title?: string };
  options?: Array<{ id: string; text: string; conditions?: unknown[]; next: string }>;
  cases?: Array<{ condition: unknown; next: string }>; elseNext?: string; writes?: Array<{ key: string; op: string; value: unknown }>;
}
export interface ClassicDialogue {
  id: string; title: string; startNodeId: string;
  backgroundMediaId?: string;
  typewriter: { enabled: boolean; charsPerSecond: number; autoAdvanceMs: number };
  nodes: ClassicDialogueNode[];
}
export type ClassicCaseVisibility = "public" | "title" | "hidden";

export interface ClassicTestCaseView {
  id: string;
  visibility: ClassicCaseVisibility;
  name?: string;
  stdin?: string;
  expected?: string;
  mode?: string;
  tolerance?: number;
}

export interface ClassicLevelDetail {
  courseVersion: string; revision: number;
  level: ClassicLevelSummary & { chapterId: string; teacherContent?: string };
  challenge: {
    id: string; title: string; description: string; lang: string; mode: "code" | "term"; termMode?: "script" | "explore";
    template: string; templates?: Partial<Record<string, string>>; goals: unknown[];
    requireAllGoals: boolean; presetFiles: Record<string, string>;
    c2w?: {
      command: string[];
      cwd?: string;
      runtimeChecks?: Array<{ id: string; name?: string; check: InspectorRuntimeCheck }>;
    };
    hint?: string;
  } | null;
  testCases: ClassicTestCaseView[];
  dialogues: { intro?: ClassicDialogue; outro?: ClassicDialogue };
  /** Project-level speaker registry shared by all dialogues of the course. */
  speakers: Array<{ id: string; name: string; subtitle?: string; portraitMediaId?: string }>;
  /** Exact package paths keyed by media-id; avoids probing missing extensions. */
  media?: Record<string, string[]>;
  variables: Record<string, unknown>;
}
export interface ClassicCaseVerdict {
  caseId: string; visibility: ClassicCaseVisibility; passed: boolean; reason: "ok" | "output" | "stderr" | "timeout" | "missing";
  actual?: string; stderr?: string; exitCode?: number; expected?: string; diff?: Array<{ line: number; expected: string; actual: string }>;
}
export interface ClassicAttemptVerdict {
  attemptId: string; passed: boolean; score: number; results: ClassicCaseVerdict[];
  checks?: Array<{ checkId: string; passed: boolean }>;
  completionId?: string; outroDialogueId?: string; createdAt: string; progress: ClassicOutline["progress"];
}
export const classic = {
  outline: (id: string) => request<ClassicOutline>(`/api/v1/courses/${id}/classic`),
  level: (id: string, levelId: string) => request<ClassicLevelDetail>(`/api/v1/courses/${id}/classic/levels/${encodeURIComponent(levelId)}`),
  attempt: (id: string, levelId: string, body: { attemptId: string; courseVersion: string; baseRevision: number; levelId: string; challengeId: string; codeHash: string; introTrace: Array<{ nodeId: string; optionId: string }>; runs: Array<{ caseId: string; stdout: string; stderr: string; exitCode: number }>; checks?: Array<{ checkId: string; passed: boolean }> }) =>
    request<{ verdict: ClassicAttemptVerdict }>(`/api/v1/courses/${id}/classic/levels/${encodeURIComponent(levelId)}/attempt`, { method: "POST", body: JSON.stringify(body) }),
  complete: (id: string, levelId: string, body: { completionId: string; baseRevision: number; outroTrace?: Array<{ nodeId: string; optionId: string }> }) =>
    request<{ completion: { completionId: string; levelId: string; completedAt: string }; progress: ClassicOutline["progress"] }>(`/api/v1/courses/${id}/classic/levels/${encodeURIComponent(levelId)}/complete`, { method: "POST", body: JSON.stringify(body) }),
  startNarrative: (id: string, levelId: string, body: { completionId: string; baseRevision: number; introTrace: Array<{ nodeId: string; optionId: string }> }) =>
    request<{ completion: { completionId: string; levelId: string; completedAt: string } | null; outroDialogueId?: string; progress: ClassicOutline["progress"] }>(`/api/v1/courses/${id}/classic/levels/${encodeURIComponent(levelId)}/narrative`, { method: "POST", body: JSON.stringify(body) }),
};
