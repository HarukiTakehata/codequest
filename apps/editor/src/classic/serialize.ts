/** classic pack <-> editor document conversion. Pure TypeScript, no DOM APIs. */
import { classicCourseSchema, classicDialogueSchema, classicLevelSchema } from "../../../../src/lib/classic/format";
import type { ClassicDialogueJson, ClassicLevelJson } from "../../../../src/lib/classic/format";
import type { ClassicDocument } from "./model";

export const CLASSIC_MANIFEST_SCHEMA = "codequest-classic-pack-1";

export function serializeClassic(doc: ClassicDocument): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(doc.files)) {
    if (/^(?:challenges|licenses|media|sounds)\//.test(path)) files[path] = text;
  }
  const course = classicCourseSchema.safeParse(doc.course);
  files["classic/course.json"] = JSON.stringify(course.success ? course.data : doc.course, null, 2);
  for (const [id, level] of Object.entries(doc.levels)) {
    const parsed = classicLevelSchema.safeParse(level);
    files[`classic/levels/${id}.json`] = JSON.stringify(parsed.success ? parsed.data : level, null, 2);
  }
  for (const [id, dialogue] of Object.entries(doc.dialogues)) {
    const parsed = classicDialogueSchema.safeParse(dialogue);
    files[`classic/dialogues/${id}.json`] = JSON.stringify(parsed.success ? parsed.data : dialogue, null, 2);
  }
  return files;
}

function firstProblem(label: string, result: { success: false; error: { issues: Array<{ message: string }> } }): string {
  return `${label}: ${result.error.issues[0]?.message ?? "格式不合法"}`;
}

/** Rebuilds a classic document from a server pack; sealed files never reach the browser. */
export function classicDocumentFromFiles(files: Record<string, string>): ClassicDocument {
  return requireDocument(Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith("sealed/"))));
}

function requireDocument(files: Record<string, string>): ClassicDocument {
  const rawCourse = files["classic/course.json"];
  if (typeof rawCourse !== "string") throw new Error("缺少 classic/course.json，无法导入为 classic 课程。");
  let courseValue: unknown;
  try { courseValue = JSON.parse(rawCourse); }
  catch { throw new Error("classic/course.json 不是合法 JSON。"); }
  const course = classicCourseSchema.safeParse(courseValue);
  if (!course.success) throw new Error(firstProblem("课程信息无效", course));

  const levels: Record<string, ClassicLevelJson> = {};
  for (const [path, text] of Object.entries(files)) {
    const match = /^classic\/levels\/([a-z0-9][a-z0-9_-]*)\.json$/.exec(path);
    if (!match) continue;
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { throw new Error(`${path} 不是合法 JSON。`); }
    const level = classicLevelSchema.safeParse(value);
    if (!level.success) throw new Error(firstProblem(path, level));
    if (level.data.id !== match[1]) throw new Error(`${path} 的文件名必须等于关卡 id。`);
    levels[level.data.id] = level.data;
  }
  const dialogues: Record<string, ClassicDialogueJson> = {};
  for (const [path, text] of Object.entries(files)) {
    const match = /^classic\/dialogues\/([a-z0-9][a-z0-9_-]*)\.json$/.exec(path);
    if (!match) continue;
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { throw new Error(`${path} 不是合法 JSON。`); }
    const dialogue = classicDialogueSchema.safeParse(value);
    if (!dialogue.success) throw new Error(firstProblem(path, dialogue));
    if (dialogue.data.id !== match[1]) throw new Error(`${path} 的文件名必须等于对话 id。`);
    dialogues[dialogue.data.id] = dialogue.data;
  }
  const reuseFiles: Record<string, string> = {};
  for (const [path, text] of Object.entries(files)) {
    if (/^(?:challenges|licenses|media|sounds)\//.test(path)) reuseFiles[path] = text;
  }
  return { course: course.data, levels, dialogues, files: reuseFiles };
}

export function isClassicManifest(value: unknown): value is { schema: string; files: Record<string, string> } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as { schema?: unknown; files?: unknown };
  return record.schema === CLASSIC_MANIFEST_SCHEMA && Boolean(record.files)
    && typeof record.files === "object" && !Array.isArray(record.files)
    && Object.values(record.files as Record<string, unknown>).every((item) => typeof item === "string");
}

/** Accepts a full manifest or one classic JSON document (course / level / dialogue / challenge). */
export function parseClassicImport(name: string, text: string, current: ClassicDocument): ClassicDocument {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error(`${name} 不是合法 JSON。`); }
  if (isClassicManifest(value)) return requireDocument(value.files);

  // A single-file import keeps the rest of the current pack; a course file replaces its entry.
  const candidate: Record<string, string> = { ...serializeClassic(current) };
  if (classicCourseSchema.safeParse(value).success) {
    candidate["classic/course.json"] = text;
  } else if (classicLevelSchema.safeParse(value).success) {
    const level = value as ClassicLevelJson;
    candidate[`classic/levels/${level.id}.json`] = text;
  } else if (classicDialogueSchema.safeParse(value).success) {
    const dialogue = value as ClassicDialogueJson;
    candidate[`classic/dialogues/${dialogue.id}.json`] = text;
  } else {
    const id = typeof (value as { id?: unknown }).id === "string" ? String((value as { id: string }).id) : "";
    if (!id) throw new Error(`${name} 不是 classic 课程文件，也不是可识别的挑战配置。`);
    candidate[`challenges/${id}.json`] = text;
  }
  return requireDocument(candidate);
}
