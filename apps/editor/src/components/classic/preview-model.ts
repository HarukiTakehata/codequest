import { challengeSchema, type ChallengeJson } from "../../../../../src/lib/course-format";
import type { ClassicDocument } from "../../classic/model";

export interface ClassicPreviewCase {
  id: string;
  name: string;
  stdin: string;
  expected: string;
  mode?: string;
}

export interface ClassicPreviewData {
  levelId: string;
  levelIndex: number;
  level: NonNullable<ClassicDocument["levels"][string]>;
  chapterTitle: string;
  challenge: ChallengeJson | null;
  cases: ClassicPreviewCase[];
  introDialogueId?: string;
  introDialogue?: ClassicDocument["dialogues"][string];
}

export interface ClassicPreviewTocLevel {
  id: string;
  title: string;
  /** One-based position in the course-level order, not the position within a chapter. */
  order: number;
}

export interface ClassicPreviewTocGroup {
  /** Null identifies the fallback group for levels without a valid chapter reference. */
  id: string | null;
  title: string | null;
  levels: ClassicPreviewTocLevel[];
}

export function getClassicPreviewToc(doc: ClassicDocument): ClassicPreviewTocGroup[] {
  const groups: ClassicPreviewTocGroup[] = doc.course.chapters.map((chapter) => ({
    id: chapter.id,
    title: chapter.title,
    levels: [],
  }));
  const byChapter = new Map(groups.map((group) => [group.id, group]));
  const unassigned: ClassicPreviewTocGroup = { id: null, title: null, levels: [] };

  doc.course.levelOrder.forEach((id, index) => {
    const level = doc.levels[id];
    if (!level) return;
    const group = level.chapterId ? byChapter.get(level.chapterId) : undefined;
    (group ?? unassigned).levels.push({ id, title: level.title || id, order: index + 1 });
  });

  if (unassigned.levels.length > 0) groups.push(unassigned);
  return groups;
}

function readJson(doc: ClassicDocument, path: string | undefined): unknown {
  if (!path) return undefined;
  const raw = doc.files[path];
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
}

export function getClassicPreviewData(doc: ClassicDocument, levelId?: string | null): ClassicPreviewData | null {
  const order = doc.course.levelOrder;
  const resolvedId = levelId && doc.levels[levelId] ? levelId : order[0];
  if (!resolvedId) return null;
  const level = doc.levels[resolvedId];
  if (!level) return null;

  const rawChallenge = readJson(doc, `challenges/${level.challenge.challengeId}.json`);
  const parsedChallenge = challengeSchema.safeParse(rawChallenge);
  const challenge = parsedChallenge.success ? parsedChallenge.data : null;
  const judgeId = level.challenge.publicJudgeId ?? challenge?.judge;
  const rawJudge = readJson(doc, `judges/${judgeId}.json`);
  const cases: ClassicPreviewCase[] = [];
  if (rawJudge && typeof rawJudge === "object" && Array.isArray((rawJudge as { cases?: unknown }).cases)) {
    for (const value of (rawJudge as { cases: unknown[] }).cases) {
      if (!value || typeof value !== "object") continue;
      const item = value as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.name !== "string" || typeof item.stdin !== "string" || typeof item.expected !== "string") continue;
      cases.push({
        id: item.id,
        name: item.name,
        stdin: item.stdin,
        expected: item.expected,
        mode: typeof item.mode === "string" ? item.mode : undefined,
      });
    }
  }

  return {
    levelId: resolvedId,
    levelIndex: order.indexOf(resolvedId),
    level,
    chapterTitle: doc.course.chapters.find((chapter) => chapter.id === level.chapterId)?.title ?? level.chapterId,
    challenge,
    cases,
    introDialogueId: level.dialogue.introDialogueId,
    introDialogue: level.dialogue.introDialogueId ? doc.dialogues[level.dialogue.introDialogueId] : undefined,
  };
}
