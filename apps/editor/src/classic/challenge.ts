import { challengeSchema, type ChallengeJson } from "../../../../src/lib/course-format";
import { nowIso, type ClassicDocument } from "./model";

export function readClassicChallenge(doc: ClassicDocument, challengeId: string): ChallengeJson | null {
  const raw = doc.files[`challenges/${challengeId}.json`];
  if (!raw) return null;
  try {
    const parsed = challengeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function updateClassicChallenge(
  doc: ClassicDocument,
  challengeId: string,
  patch: Partial<ChallengeJson>,
): ClassicDocument {
  const current = readClassicChallenge(doc, challengeId);
  if (!current) return doc;
  const parsed = challengeSchema.safeParse({ ...current, ...patch });
  if (!parsed.success) return doc;
  return {
    ...doc,
    files: {
      ...doc.files,
      [`challenges/${challengeId}.json`]: JSON.stringify(parsed.data, null, 2),
    },
    course: { ...doc.course, updatedAt: nowIso() },
  };
}
