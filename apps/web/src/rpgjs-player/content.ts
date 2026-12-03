import type { Challenge, JudgeConfig, ScriptJudgeConfig } from "../types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const LANGS = new Set(["javascript", "python", "cpp", "shell", "java"]);

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function challengeFrom(value: unknown): Challenge | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") return null;
  if (typeof value.lang !== "string" || !LANGS.has(value.lang)) return null;
  const lang = value.lang as Challenge["lang"];
  const templates = stringRecord(value.templates);
  const template = typeof value.template === "string" && value.template.length > 0
    ? value.template
    : templates[lang] ?? "";
  const mode = value.mode === "term" ? "term" : "code";
  return {
    id: value.id,
    title: value.title,
    description: typeof value.description === "string" ? value.description : "",
    lang,
    mode,
    template,
    ...(typeof value.judge === "string" ? { judge: value.judge } : {}),
    goals: Array.isArray(value.goals) ? value.goals as Challenge["goals"] : [],
    requireAllGoals: value.requireAllGoals === true,
    presetFiles: stringRecord(value.presetFiles),
    ...(value.termMode === "script" || value.termMode === "explore" ? { termMode: value.termMode } : {}),
    ...(typeof value.token === "string" ? { token: value.token } : {}),
    ...(typeof value.hint === "string" ? { hint: value.hint } : {}),
  };
}

function judgeFrom(value: unknown): JudgeConfig | ScriptJudgeConfig | null {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.cases) || value.cases.length === 0) return null;
  if (value.kind === "script") return { ...value, id: value.id, kind: "script" } as unknown as ScriptJudgeConfig;
  return { ...value, id: value.id, kind: "oi" } as unknown as JudgeConfig;
}

function readJson<T>(text: string | undefined, convert: (value: unknown) => T | null): T | null {
  if (text === undefined) return null;
  try {
    return convert(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** Load public challenge and judge definitions from a course pack or editor draft files. */
export function parseCourseContent(files: Record<string, string>): {
  challenges: Record<string, Challenge>;
  judges: Record<string, JudgeConfig | ScriptJudgeConfig>;
} {
  const challenges: Record<string, Challenge> = {};
  const judges: Record<string, JudgeConfig | ScriptJudgeConfig> = {};
  for (const [path, text] of Object.entries(files)) {
    if (path.startsWith("challenges/") && path.endsWith(".json")) {
      const challenge = readJson(text, challengeFrom);
      if (challenge) challenges[challenge.id] = challenge;
    } else if (path.startsWith("judges/") && path.endsWith(".json")) {
      const judge = readJson(text, judgeFrom);
      if (judge) judges[judge.id] = judge;
    }
  }
  return { challenges, judges };
}
