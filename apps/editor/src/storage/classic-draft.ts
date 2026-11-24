import type { ClassicDocument, ClassicUi } from "../classic/model";

/** Legacy active-draft mirror. Kept in sync so older builds and tests keep restoring the open course. */
export const CLASSIC_DRAFT_KEY = "codequest-classic-draft-v1";
/** One snapshot per course; the legacy key above always mirrors the currently open course. */
export const CLASSIC_DRAFT_PREFIX = "codequest-classic-draft-v2:";

export interface ClassicDraftRecord {
  schema: 2;
  /** Stable local identity (`classic:<courseId>` for server courses, legacy id for old drafts). */
  draftId: string;
  document: ClassicDocument;
  ui: ClassicUi;
  savedAt: string;
}

export interface ClassicDraftSummary {
  kind: "classic";
  draftId: string;
  courseId: string;
  title: string;
  slug: string;
  version: string;
  savedAt: string;
  levels: number;
}

export function classicDraftIdFor(courseId: string): string {
  return `classic:${courseId}`;
}

function parseRecord(text: string | null): ClassicDraftRecord | null {
  if (!text) return null;
  try {
    const record = JSON.parse(text) as Partial<ClassicDraftRecord>;
    if (record.schema !== 2 || !record.document?.course || !record.document.levels || !record.document.dialogues || !record.document.files) return null;
    return {
      schema: 2,
      draftId: typeof record.draftId === "string" && record.draftId ? record.draftId : "classic-local-draft",
      document: record.document,
      ui: { ...record.ui, tab: record.ui?.tab ?? "course", levelId: record.ui?.levelId ?? null, dialogueId: record.ui?.dialogueId ?? null, nodeId: record.ui?.nodeId ?? null },
      savedAt: typeof record.savedAt === "string" ? record.savedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Restores the course that was open last (the legacy key always mirrors it). */
export function loadClassicDraft(): ClassicDraftRecord | null {
  const store = storage();
  if (!store) return null;
  const legacy = parseRecord(store.getItem(CLASSIC_DRAFT_KEY));
  if (legacy) return legacy;
  const snapshots = listClassicDraftRecords();
  return snapshots.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
}

export function loadClassicDraftById(draftId: string): ClassicDraftRecord | null {
  const store = storage();
  if (!store) return null;
  const snapshot = parseRecord(store.getItem(`${CLASSIC_DRAFT_PREFIX}${draftId}`));
  if (snapshot) return snapshot;
  const legacy = parseRecord(store.getItem(CLASSIC_DRAFT_KEY));
  return legacy?.draftId === draftId ? legacy : null;
}

function listClassicDraftRecords(): ClassicDraftRecord[] {
  const store = storage();
  if (!store) return [];
  const records = new Map<string, ClassicDraftRecord>();
  const keep = (record: ClassicDraftRecord | null) => {
    if (!record) return;
    const existing = records.get(record.draftId);
    if (!existing || existing.savedAt < record.savedAt) records.set(record.draftId, record);
  };
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key?.startsWith(CLASSIC_DRAFT_PREFIX)) continue;
      keep(parseRecord(store.getItem(key)));
    }
    keep(parseRecord(store.getItem(CLASSIC_DRAFT_KEY)));
  } catch {
    /* storage may be disabled */
  }
  return [...records.values()];
}

export function listClassicDrafts(): ClassicDraftSummary[] {
  return listClassicDraftRecords()
    .map((record) => ({
      kind: "classic" as const,
      draftId: record.draftId,
      courseId: record.document.course.id,
      title: record.document.course.title || record.document.course.id,
      slug: record.document.course.slug,
      version: record.document.course.version,
      savedAt: record.savedAt,
      levels: record.document.course.levelOrder.length,
    }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function saveClassicDraft(document: ClassicDocument, ui: ClassicUi, draftId = classicDraftIdFor(document.course.id)): boolean {
  const store = storage();
  if (!store) return false;
  const record: ClassicDraftRecord = {
    schema: 2, draftId, document, ui, savedAt: new Date().toISOString(),
  };
  const text = JSON.stringify(record);
  try {
    store.setItem(`${CLASSIC_DRAFT_PREFIX}${draftId}`, text);
    store.setItem(CLASSIC_DRAFT_KEY, text);
    return true;
  } catch {
    return false;
  }
}

export function clearClassicDraft(draftId?: string): void {
  const store = storage();
  if (!store) return;
  try {
    if (draftId) store.removeItem(`${CLASSIC_DRAFT_PREFIX}${draftId}`);
    const legacy = parseRecord(store.getItem(CLASSIC_DRAFT_KEY));
    if (!draftId || legacy?.draftId === draftId) store.removeItem(CLASSIC_DRAFT_KEY);
  } catch {
    /* storage may be disabled */
  }
}
