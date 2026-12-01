import { classicChallengeSchema, type ClassicChallengeJson } from "../../../../src/lib/classic/format";
import { nowIso, type ClassicDocument } from "./model";

export function readClassicChallenge(doc: ClassicDocument, challengeId: string): ClassicChallengeJson | null {
  const raw = doc.files[`challenges/${challengeId}.json`];
  if (!raw) return null;
  try {
    const parsed = classicChallengeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function updateClassicChallenge(
  doc: ClassicDocument,
  challengeId: string,
  patch: Partial<ClassicChallengeJson>,
): ClassicDocument {
  const current = readClassicChallenge(doc, challengeId);
  if (!current) return doc;
  const parsed = classicChallengeSchema.safeParse({ ...current, ...patch });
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
