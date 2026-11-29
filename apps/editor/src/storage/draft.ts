import type { DraftRecord } from "../model/types";

const DB_NAME = "codequest-editor";
const STORE = "projects";
const DRAFT_KEY = "local-draft";
const FALLBACK_KEY = "codequest-editor-draft-v1";
export const LEGACY_MAP_KEY = "codequest-rpgjs-map-v1";

export type SaveTarget = "indexeddb" | "localstorage" | "failed";

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") { resolve(null); return; }
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open(DB_NAME, 1); } catch { resolve(null); return; }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function readFromStore(database: IDBDatabase): Promise<DraftRecord | null> {
  return new Promise((resolve) => {
    try {
      const request = database.transaction(STORE, "readonly").objectStore(STORE).get(DRAFT_KEY);
      request.onsuccess = () => {
        const value = request.result as DraftRecord | undefined;
        resolve(value && value.schema === 1 ? value : null);
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** Synchronous localStorage read so the first paint already shows the restored draft. */
export function loadDraftSync(): { record: DraftRecord; source: "localstorage" } | null {
  try {
    const text = localStorage.getItem(FALLBACK_KEY);
    if (text) {
      const parsed = JSON.parse(text) as DraftRecord;
      if (parsed.schema === 1 && parsed.bundle?.project?.maps && parsed.bundle.maps && parsed.bundle.files) {
        return { record: parsed, source: "localstorage" };
      }
    }
  } catch { /* storage may be disabled or corrupt */ }
  return null;
}

export async function loadDraft(): Promise<{ record: DraftRecord; source: "indexeddb" | "localstorage" } | null> {
  const database = await openDatabase();
  if (database) {
    const record = await readFromStore(database);
    database.close();
    if (record) return { record, source: "indexeddb" };
  }
  return loadDraftSync();
}

export async function saveDraft(record: DraftRecord): Promise<SaveTarget> {
  const database = await openDatabase();
  if (database) {
    try {
      await new Promise<void>((resolve, reject) => {
        const request = database.transaction(STORE, "readwrite").objectStore(STORE).put(record, DRAFT_KEY);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      database.close();
      return "indexeddb";
    } catch {
      database.close();
    }
  }
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(record));
    return "localstorage";
  } catch {
    return "failed";
  }
}

export function loadLegacyMap(): string | null {
  try { return localStorage.getItem(LEGACY_MAP_KEY); } catch { return null; }
}

/** Mirror for the previous M6d browser draft and its Chromium acceptance script. */
export function mirrorLegacyMap(text: string): void {
  try { localStorage.setItem(LEGACY_MAP_KEY, text); } catch { /* quota or disabled storage */ }
}

export function clearDraft(): void {
  try { localStorage.removeItem(FALLBACK_KEY); } catch { /* ignore */ }
  void openDatabase().then((database) => {
    if (!database) return;
    try { database.transaction(STORE, "readwrite").objectStore(STORE).delete(DRAFT_KEY); } catch { /* ignore */ }
    database.close();
  });
}
