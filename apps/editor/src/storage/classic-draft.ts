import type { ClassicDocument, ClassicUi } from "../classic/model";

export const CLASSIC_DRAFT_KEY = "codequest-classic-draft-v1";

export interface ClassicDraftRecord {
  schema: 2;
  draftId: "classic-local-draft";
  document: ClassicDocument;
  ui: ClassicUi;
  savedAt: string;
}

export function loadClassicDraft(): ClassicDraftRecord | null {
  try {
    const text = localStorage.getItem(CLASSIC_DRAFT_KEY);
    if (!text) return null;
    const record = JSON.parse(text) as ClassicDraftRecord;
    if (record.schema !== 2 || !record.document?.course || !record.document.levels || !record.document.dialogues || !record.document.files) return null;
    return { ...record, ui: { ...record.ui, nodeId: record.ui.nodeId ?? null } };
  } catch { return null; }
}

export function saveClassicDraft(document: ClassicDocument, ui: ClassicUi): boolean {
  try {
    const record: ClassicDraftRecord = {
      schema: 2, draftId: "classic-local-draft", document, ui, savedAt: new Date().toISOString(),
    };
    localStorage.setItem(CLASSIC_DRAFT_KEY, JSON.stringify(record));
    return true;
  } catch { return false; }
}

export function clearClassicDraft(): void {
  try { localStorage.removeItem(CLASSIC_DRAFT_KEY); } catch { /* storage may be disabled */ }
}
