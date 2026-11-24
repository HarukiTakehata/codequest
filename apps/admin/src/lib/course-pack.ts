import { LocalizedError, type CoursePack } from "../api";

export const CLASSIC_COURSE_ENTRY = "classic/course.json";

const LEGACY_ENTRY_PATHS = new Set(["course.json", "start.txt"]);
const RPGJS_PACK_PATHS = /^(?:project\.json|maps\/|tilesets\/|events\/|database\/|artifact\.json)/;
const DIFFICULTIES = new Set(["beginner", "intermediate", "advanced"]);

export interface CoursePackMetadata {
  id: string;
  slug: string;
  title: string;
  summary: string;
  langs: string[];
  difficulty: string;
  version: string;
}

export interface ParsedCoursePack {
  pack: CoursePack;
  metadata: CoursePackMetadata;
}

function invalidEntry(): LocalizedError {
  return new LocalizedError("coursePack.invalidClassicEntry");
}

function readString(source: Record<string, unknown>, field: string): string {
  const value = source[field];
  if (typeof value !== "string" || value.trim() === "") throw invalidEntry();
  return value;
}

function parseMetadata(pack: CoursePack): CoursePackMetadata {
  let parsed: unknown;
  try {
    parsed = JSON.parse(pack[CLASSIC_COURSE_ENTRY] ?? "");
  } catch {
    throw new LocalizedError("coursePack.invalidClassicEntry");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new LocalizedError("coursePack.invalidClassicEntry");
  }
  const course = parsed as Record<string, unknown>;
  if (course.courseKind !== "classic") throw invalidEntry();
  const langs = course.langs;
  if (!Array.isArray(langs) || langs.length === 0 || langs.some((lang) => typeof lang !== "string" || lang === "")) {
    throw invalidEntry();
  }
  if (typeof course.summary !== "string") throw invalidEntry();
  if (typeof course.difficulty !== "string" || !DIFFICULTIES.has(course.difficulty)) throw invalidEntry();
  return {
    id: readString(course, "id"),
    slug: readString(course, "slug"),
    title: readString(course, "title"),
    summary: course.summary,
    langs: [...langs] as string[],
    difficulty: course.difficulty,
    version: readString(course, "version"),
  };
}

/**
 * Client-side preflight for the published classic course format.
 * The Worker still runs the authoritative schema, reference, license, and
 * judge validation; this function only blocks obvious wrong-pack uploads.
 */
export function parseCoursePack(text: string): ParsedCoursePack {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LocalizedError("pack.invalidJson");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new LocalizedError("pack.invalidObject");
  }
  const entries = Object.entries(parsed);
  if (entries.length === 0) throw new LocalizedError("pack.empty");
  if (entries.some(([, value]) => typeof value !== "string")) {
    throw new LocalizedError("pack.invalidValues");
  }
  const pack = parsed as CoursePack;
  if (new TextEncoder().encode(JSON.stringify(pack)).length > 1_500_000) {
    throw new LocalizedError("pack.tooLarge");
  }
  for (const path of Object.keys(pack)) {
    if (path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      throw new LocalizedError("pack.invalidPath", { path });
    }
    if (LEGACY_ENTRY_PATHS.has(path)) throw new LocalizedError("coursePack.legacyRemoved");
    if (RPGJS_PACK_PATHS.test(path)) throw new LocalizedError("coursePack.rpgjsRemoved");
  }
  if (pack[CLASSIC_COURSE_ENTRY] === undefined) {
    throw new LocalizedError("coursePack.missingClassicEntry");
  }
  return { pack, metadata: parseMetadata(pack) };
}
