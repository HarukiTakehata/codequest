import {
  challengeSchema, judgeSchema, licenseSchema, type ChallengeJson, type JudgeJson, type LicenseEntry,
} from "../course-format.ts";
import { classicIssue, classicZodIssues, mediaIdFromPackagePath, parseClassicJson, type ClassicValidationIssue } from "./validation-helpers.ts";

export interface ClassicJudgeEntry {
  judge: JudgeJson;
  path: string;
  sealed: boolean;
}

export interface ClassicReuse {
  challenges: ChallengeJson[];
  judges: JudgeJson[];
  challengeById: Map<string, ChallengeJson>;
  judgeById: Map<string, ClassicJudgeEntry>;
  licenses: LicenseEntry[];
  mediaIds: Set<string>;
  mediaPaths: Map<string, string[]>;
}

export function validateClassicReuse(files: Record<string, string>, issues: ClassicValidationIssue[]): ClassicReuse {
  const challenges: ChallengeJson[] = [];
  const challengeById = new Map<string, ChallengeJson>();
  for (const [path] of Object.entries(files)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const parsed = challengeSchema.safeParse(value);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path, "CHALLENGE_INVALID")); continue; }
    const challenge = parsed.data;
    if (path !== `challenges/${challenge.id}.json`) issues.push(classicIssue("CHALLENGE_INVALID", path, "挑战文件名必须等于挑战 id", "$.id"));
    if (challengeById.has(challenge.id)) issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战 id 重复: ${challenge.id}`, "$.id"));
    challengeById.set(challenge.id, challenge);
    challenges.push(challenge);
  }
  const judges: JudgeJson[] = [];
  const judgeById = new Map<string, ClassicJudgeEntry>();
  for (const [path] of Object.entries(files)) {
    if (!/^(?:judges|sealed\/judges)\/[^/]+\.json$/.test(path)) continue;
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const sealed = path.startsWith("sealed/");
    const marked = Boolean(value && typeof value === "object" && !Array.isArray(value) && "sealed" in value && (value as Record<string, unknown>).sealed === true);
    const raw = value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : value;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) delete (raw as Record<string, unknown>).sealed;
    const parsed = judgeSchema.safeParse(raw);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path, "JUDGE_INVALID")); continue; }
    const judge = parsed.data;
    if (sealed !== marked) issues.push(classicIssue("JUDGE_INVALID", path, "sealed 标记必须与所在目录一致", "$.sealed"));
    if (path !== `${sealed ? "sealed/judges" : "judges"}/${judge.id}.json`) issues.push(classicIssue("JUDGE_INVALID", path, "判题文件名必须等于判题 id", "$.id"));
    if (judgeById.has(judge.id)) issues.push(classicIssue("JUDGE_INVALID", path, `判题 id 重复: ${judge.id}`, "$.id"));
    if (judge.cases.length > 50) issues.push(classicIssue("BUDGET_EXCEEDED", path, "每个 judge 最多 50 个测试点", "$.cases"));
    judgeById.set(judge.id, { judge, path, sealed });
    judges.push(judge);
  }
  const licenses: LicenseEntry[] = [];
  const licenseIds = new Set<string>();
  for (const [path] of Object.entries(files)) {
    if (!/^licenses\/[^/]+\.json$/.test(path)) continue;
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const parsed = licenseSchema.safeParse(value);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path, "LICENSE_INVALID")); continue; }
    if (licenseIds.has(parsed.data.id)) issues.push(classicIssue("LICENSE_INVALID", path, `许可 id 重复: ${parsed.data.id}`, "$.id"));
    licenseIds.add(parsed.data.id);
    licenses.push(parsed.data);
  }
  const mediaIds = new Set<string>();
  const mediaPaths = new Map<string, string[]>();
  for (const path of Object.keys(files).filter((item) => /^(?:media|sounds)\//.test(item))) {
    const mediaId = mediaIdFromPackagePath(path);
    mediaIds.add(mediaId);
    mediaPaths.set(mediaId, [...(mediaPaths.get(mediaId) ?? []), path]);
    if (!licenses.some((license) => license.asset === mediaId || (license.pack && mediaId.startsWith(`${license.pack}/`)))) {
      issues.push(classicIssue("E_LICENSE_MISSING", path, `媒体缺少许可登记: ${mediaId}`, "$.asset"));
    }
  }
  return { challenges, judges, challengeById, judgeById, licenses, mediaIds, mediaPaths };
}
