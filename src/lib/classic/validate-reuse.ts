import { licenseSchema, type LicenseEntry } from "../course-format.ts";
import {
  classicChallengeSchema, type ClassicChallengeJson,
} from "./format.ts";
import { classicIssue, classicZodIssues, mediaIdFromPackagePath, parseClassicJson, type ClassicValidationIssue } from "./validation-helpers.ts";

export interface ClassicReuse {
  challenges: ClassicChallengeJson[];
  challengeById: Map<string, ClassicChallengeJson>;
  licenses: LicenseEntry[];
  mediaIds: Set<string>;
  mediaPaths: Map<string, string[]>;
}

export function validateClassicReuse(files: Record<string, string>, issues: ClassicValidationIssue[]): ClassicReuse {
  const challenges: ClassicChallengeJson[] = [];
  const challengeById = new Map<string, ClassicChallengeJson>();
  for (const [path] of Object.entries(files)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const parsed = classicChallengeSchema.safeParse(value);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path, "CHALLENGE_INVALID")); continue; }
    const challenge = parsed.data;
    if (path !== `challenges/${challenge.id}.json`) issues.push(classicIssue("CHALLENGE_INVALID", path, "挑战文件名必须等于挑战 id", "$.id"));
    if (challengeById.has(challenge.id)) issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战 id 重复: ${challenge.id}`, "$.id"));
    challengeById.set(challenge.id, challenge);
    challenges.push(challenge);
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
  return { challenges, challengeById, licenses, mediaIds, mediaPaths };
}
