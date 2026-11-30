import type { JudgeJson } from "../course-format.ts";
import type { ClassicLevelJson } from "./format.ts";
import type { ClassicProgressData } from "./progress-schema.ts";
import type { ValidatedClassicPack } from "./validate.ts";

export function classicOutline(pack: ValidatedClassicPack, progress: ClassicProgressData) {
  const levels = pack.course.levelOrder.map((levelId, index) => {
    const level = pack.levels[levelId]!;
    const state = progress.levels[levelId] ?? { status: "locked" as const };
    const challenge = pack.challenges.find((item) => item.id === level.challenge.challengeId)!;
    return {
      id: level.id, chapterId: level.chapterId, order: index + 1,
      title: level.title, summary: level.summary, objective: level.objective,
      estimatedMinutes: level.estimatedMinutes, lang: challenge.lang,
      rewardPoints: level.rewards.points ?? 0, status: state.status,
      attemptCount: "attemptCount" in state ? state.attemptCount : 0,
      bestScore: state.status === "completed" ? state.bestScore : undefined,
      passedAt: state.status === "completed" ? state.passedAt : undefined,
      completionId: state.status === "completed" || state.status === "awaiting_outro" ? state.completionId : undefined,
      introDialogueId: level.dialogue.introDialogueId,
      outroDialogueId: level.dialogue.outroDialogueId,
      unlockReason: state.status === "locked"
        ? (level.unlock.kind === "sequential" ? "previous_level" : "condition")
        : undefined,
    };
  });
  const completed = levels.filter((level) => level.status === "completed").length;
  return {
    course: {
      id: pack.course.id, slug: pack.course.slug, title: pack.course.title,
      summary: pack.course.summary, langs: pack.course.langs, difficulty: pack.course.difficulty,
      version: pack.course.version, kind: "classic" as const,
    },
    chapters: pack.course.chapters.map((chapter) => {
      const chapterLevels = levels.filter((level) => level.chapterId === chapter.id);
      return {
        ...chapter, levelIds: chapterLevels.map((level) => level.id),
        completed: chapterLevels.filter((level) => level.status === "completed").length,
        total: chapterLevels.length,
      };
    }),
    levels,
    progress: {
      revision: progress.revision, currentLevelId: progress.current_level_id,
      completed, total: levels.length, points: progress.points, variables: progress.variables,
    },
  };
}

export function classicLevelDetail(
  pack: ValidatedClassicPack,
  progress: ClassicProgressData,
  level: ClassicLevelJson,
) {
  const challenge = pack.challenges.find((item) => item.id === level.challenge.challengeId)!;
  const publicJudgeId = level.challenge.publicJudgeId ?? challenge.judge!;
  const publicJudge = pack.judgeById.get(publicJudgeId)!.judge as Extract<JudgeJson, { kind: "oi" }>;
  const { token: _token, judge: _judge, ...publicChallenge } = challenge;
  const state = progress.levels[level.id]!;
  return {
    courseVersion: pack.course.version,
    revision: progress.revision,
    level: {
      id: level.id, chapterId: level.chapterId, title: level.title,
      summary: level.summary, objective: level.objective,
      estimatedMinutes: level.estimatedMinutes, rewardPoints: level.rewards.points ?? 0,
      status: state.status,
      attemptCount: "attemptCount" in state ? state.attemptCount : 0,
      bestScore: state.status === "completed" ? state.bestScore : undefined,
      completionId: state.status === "completed" || state.status === "awaiting_outro" ? state.completionId : undefined,
      introDialogueId: level.dialogue.introDialogueId,
      outroDialogueId: level.dialogue.outroDialogueId,
    },
    challenge: publicChallenge,
    publicJudge: {
      id: publicJudge.id,
      cases: publicJudge.cases.map((test) => ({
        id: test.id, name: test.name, stdin: test.stdin, expected: test.expected,
        mode: test.mode, weight: test.weight,
      })),
    },
    dialogues: {
      intro: level.dialogue.introDialogueId ? pack.dialogues[level.dialogue.introDialogueId] : undefined,
      outro: level.dialogue.outroDialogueId ? pack.dialogues[level.dialogue.outroDialogueId] : undefined,
    },
    speakers: pack.course.speakers,
    media: pack.mediaPaths,
    variables: progress.variables,
  };
}
