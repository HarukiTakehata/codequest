import type { DraftRecord } from "../model/types";

const DB_NAME = "codequest-editor";
const STORE = "projects";
const DRAFT_KEY = "local-draft";
const FALLBACK_KEY = "codequest-editor-draft-v1";
const SNAPSHOT_PREFIX = "codequest-editor-draft-v2:";
export const LEGACY_MAP_KEY = "codequest-rpgjs-map-v1";

export type SaveTarget = "indexeddb" | "localstorage" | "failed";

export interface DraftSummary {
  kind: "rpgjs";
  draftId: string;
  projectId: string;
  title: string;
  slug: string;
  version: string;
  savedAt: string;
  maps: number;
  source: "indexeddb" | "localstorage";
}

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

function readFromStore(database: IDBDatabase, key: string): Promise<DraftRecord | null> {
  return new Promise((resolve) => {
    try {
      const request = database.transaction(STORE, "readonly").objectStore(STORE).get(key);
      request.onsuccess = () => {
        const value = request.result as DraftRecord | undefined;
        resolve(value && value.schema === 1 ? value : null);
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function readAllFromStore(database: IDBDatabase): Promise<DraftRecord[]> {
  return new Promise((resolve) => {
    try {
      const request = database.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => {
        const values = Array.isArray(request.result) ? request.result as DraftRecord[] : [];
        resolve(values.filter((value) => value && value.schema === 1 && value.bundle?.project && value.bundle?.maps && value.bundle?.files));
      };
      request.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function parseRecord(text: string | null): DraftRecord | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as DraftRecord;
    if (parsed.schema === 1 && parsed.bundle?.project?.maps && parsed.bundle.maps && parsed.bundle.files) return parsed;
  } catch { /* storage may be disabled or corrupt */ }
  return null;
}

/** Synchronous localStorage read so the first paint already shows the restored draft. */
export function loadDraftSync(): { record: DraftRecord; source: "localstorage" } | null {
  const record = parseRecord(storage()?.getItem(FALLBACK_KEY) ?? null);
  return record ? { record, source: "localstorage" } : null;
}

export async function loadDraft(): Promise<{ record: DraftRecord; source: "indexeddb" | "localstorage" } | null> {
  const database = await openDatabase();
  if (database) {
    const legacy = await readFromStore(database, DRAFT_KEY);
    if (legacy) { database.close(); return { record: legacy, source: "indexeddb" }; }
    const all = await readAllFromStore(database);
    database.close();
    const newest = all.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
    if (newest) return { record: newest, source: "indexeddb" };
  }
  return loadDraftSync();
}

export async function loadDraftById(draftId: string): Promise<{ record: DraftRecord; source: "indexeddb" | "localstorage" } | null> {
  const database = await openDatabase();
  if (database) {
    const stored = await readFromStore(database, draftId) ?? (draftId === DRAFT_KEY ? null : await readFromStore(database, DRAFT_KEY));
    database.close();
    if (stored && stored.draftId === draftId) return { record: stored, source: "indexeddb" };
  }
  const store = storage();
  const snapshot = parseRecord(store?.getItem(`${SNAPSHOT_PREFIX}${draftId}`) ?? null);
  if (snapshot) return { record: snapshot, source: "localstorage" };
  const legacy = parseRecord(store?.getItem(FALLBACK_KEY) ?? null);
  if (legacy?.draftId === draftId) return { record: legacy, source: "localstorage" };
  return null;
}

function localSnapshots(): Array<{ record: DraftRecord; source: "localstorage" }> {
  const store = storage();
  if (!store) return [];
  const records = new Map<string, DraftRecord>();
  const keep = (record: DraftRecord | null) => {
    if (!record) return;
    const existing = records.get(record.draftId);
    if (!existing || existing.savedAt < record.savedAt) records.set(record.draftId, record);
  };
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key?.startsWith(SNAPSHOT_PREFIX)) continue;
      keep(parseRecord(store.getItem(key)));
    }
    keep(parseRecord(store.getItem(FALLBACK_KEY)));
  } catch {
    /* storage may be disabled */
  }
  return [...records.values()].map((record) => ({ record, source: "localstorage" as const }));
}

/** Lists every locally saved RPGJS course so the selector can switch between them. */
export async function listDraftSnapshots(): Promise<DraftSummary[]> {
  const records = new Map<string, { record: DraftRecord; source: "indexeddb" | "localstorage" }>();
  const keep = (item: { record: DraftRecord; source: "indexeddb" | "localstorage" }) => {
    const existing = records.get(item.record.draftId);
    if (!existing || existing.record.savedAt < item.record.savedAt) records.set(item.record.draftId, item);
  };
  const database = await openDatabase();
  if (database) {
    for (const record of await readAllFromStore(database)) keep({ record, source: "indexeddb" });
    database.close();
  }
  for (const item of localSnapshots()) keep(item);
  return [...records.values()].map(({ record, source }) => ({
    kind: "rpgjs" as const,
    draftId: record.draftId,
    projectId: record.bundle.project.id,
    title: record.bundle.project.title || record.bundle.project.id,
    slug: record.bundle.project.slug,
    version: record.bundle.project.version,
    savedAt: record.savedAt,
    maps: Object.keys(record.bundle.maps).length,
    source,
  })).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function saveDraft(record: DraftRecord): Promise<SaveTarget> {
  const store = storage();
  const text = JSON.stringify(record);
  if (store) {
    try {
      store.setItem(FALLBACK_KEY, text);
      store.setItem(`${SNAPSHOT_PREFIX}${record.draftId}`, text);
    } catch {
      /* quota errors fall through to IndexedDB */
    }
  }
  const database = await openDatabase();
  if (database) {
    try {
      await new Promise<void>((resolve, reject) => {
        const request = database.transaction(STORE, "readwrite").objectStore(STORE).put(record, record.draftId);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      database.close();
      return "indexeddb";
    } catch {
      database.close();
    }
  }
  return store?.getItem(FALLBACK_KEY) === text ? "localstorage" : "failed";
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

/** Removes one local course snapshot without touching any other draft. */
export async function deleteDraft(draftId: string): Promise<void> {
  const store = storage();
  if (store) {
    try {
      store.removeItem(`${SNAPSHOT_PREFIX}${draftId}`);
      const legacy = parseRecord(store.getItem(FALLBACK_KEY));
      if (legacy?.draftId === draftId) store.removeItem(FALLBACK_KEY);
    } catch { /* storage may be disabled */ }
  }
  const database = await openDatabase();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).delete(draftId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  database.close();
}
