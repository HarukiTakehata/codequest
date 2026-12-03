/**
 * 运行时工件断点续传。
 *
 * 未完成的字节按 1 MiB 分块写入 IndexedDB；下一次下载同一 URL 时携带 `Range` + `If-Range`
 * 从持久化偏移继续。完成后调用方再把完整字节写入 Cache API。IndexedDB 不可用时直接退化为
 * 一次性下载，不阻塞运行。
 */
const DB_NAME = "codequest-runtime-partials";
const DB_VERSION = 1;
const META_STORE = "meta";
const CHUNK_STORE = "chunks";
const CHUNK_BYTES = 1024 * 1024;
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

export interface ResumableDownloadOptions {
  expectedBytes?: number;
  expectedSha256?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

interface PartialMeta {
  url: string;
  etag?: string;
  total?: number;
  received: number;
  chunkCount: number;
  expectedBytes?: number;
  sha256?: string;
  updatedAt: number;
}

interface PartialChunk {
  url: string;
  index: number;
  bytes: Blob;
}

class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export class RuntimeAssetHttpError extends Error {
  readonly response: Response;

  constructor(response: Response) {
    super(`运行时资源加载失败 (HTTP ${response.status})`);
    this.name = "RuntimeAssetHttpError";
    this.response = response;
  }
}

let databasePromise: Promise<IDBDatabase | null> | null = null;
let cleanupStarted = false;
const inflight = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

function openDatabase(): Promise<IDBDatabase | null> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let settled = false;
    const settle = (value: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "url" });
        if (!db.objectStoreNames.contains(CHUNK_STORE)) {
          db.createObjectStore(CHUNK_STORE, { keyPath: ["url", "index"] });
        }
      };
      request.onsuccess = () => settle(request.result);
      request.onerror = () => settle(null);
      request.onblocked = () => settle(null);
    } catch {
      settle(null);
    }
  });
  return databasePromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 请求失败"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB 事务失败"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB 事务被中止"));
  });
}

async function readMeta(db: IDBDatabase, url: string): Promise<PartialMeta | null> {
  const transaction = db.transaction(META_STORE, "readonly");
  const value = await requestResult(transaction.objectStore(META_STORE).get(url));
  return (value as PartialMeta | undefined) ?? null;
}

async function writeMeta(db: IDBDatabase, meta: PartialMeta): Promise<void> {
  const transaction = db.transaction(META_STORE, "readwrite");
  transaction.objectStore(META_STORE).put(meta);
  await transactionDone(transaction);
}

async function readChunks(db: IDBDatabase, meta: PartialMeta): Promise<Blob[] | null> {
  const transaction = db.transaction(CHUNK_STORE, "readonly");
  const store = transaction.objectStore(CHUNK_STORE);
  const requests: Array<Promise<PartialChunk | undefined>> = [];
  for (let index = 0; index < meta.chunkCount; index++) {
    requests.push(requestResult(store.get([meta.url, index])) as Promise<PartialChunk | undefined>);
  }
  const values = await Promise.all(requests);
  const chunks: Blob[] = [];
  let size = 0;
  for (const value of values) {
    if (!value?.bytes) return null;
    chunks.push(value.bytes);
    size += value.bytes.size;
  }
  return size === meta.received ? chunks : null;
}

async function appendChunk(db: IDBDatabase, meta: PartialMeta, bytes: Blob): Promise<void> {
  const next: PartialMeta = {
    ...meta,
    received: meta.received + bytes.size,
    chunkCount: meta.chunkCount + 1,
    updatedAt: Date.now(),
  };
  const transaction = db.transaction([META_STORE, CHUNK_STORE], "readwrite");
  transaction.objectStore(CHUNK_STORE).put({ url: meta.url, index: meta.chunkCount, bytes } satisfies PartialChunk);
  transaction.objectStore(META_STORE).put(next);
  await transactionDone(transaction);
  meta.received = next.received;
  meta.chunkCount = next.chunkCount;
  meta.updatedAt = next.updatedAt;
}

export async function clearPartialDownload(url: string): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  const transaction = db.transaction([META_STORE, CHUNK_STORE], "readwrite");
  transaction.objectStore(META_STORE).delete(url);
  const store = transaction.objectStore(CHUNK_STORE);
  const range = IDBKeyRange.bound([url, 0], [url, Number.MAX_SAFE_INTEGER]);
  const cursorRequest = store.openCursor(range);
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    store.delete(cursor.primaryKey);
    cursor.continue();
  };
  await transactionDone(transaction);
}

async function cleanupStalePartials(db: IDBDatabase): Promise<void> {
  if (cleanupStarted) return;
  cleanupStarted = true;
  try {
    const transaction = db.transaction(META_STORE, "readonly");
    const request = transaction.objectStore(META_STORE).openCursor();
    const stale: string[] = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const meta = cursor.value as PartialMeta;
      if (Date.now() - (meta.updatedAt ?? 0) > STALE_MS) stale.push(meta.url);
      cursor.continue();
    };
    await transactionDone(transaction);
    await Promise.all(stale.map((url) => clearPartialDownload(url)));
  } catch {
    /* 清理失败不影响当前下载 */
  }
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("当前浏览器无法执行 SHA-256 校验");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseContentRange(value: string | null): { start: number; total: number } | null {
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const start = Number(match[1]);
  const total = match[3] === "*" ? 0 : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(total)) return null;
  return { start, total };
}

function responseTotal(response: Response, fallback: number): number {
  const range = parseContentRange(response.headers.get("content-range"));
  if (range?.total) return range.total;
  const length = Number(response.headers.get("content-length"));
  return Number.isSafeInteger(length) && length > 0 ? length + (range?.start ?? 0) : fallback;
}

async function flush(
  db: IDBDatabase | null,
  meta: PartialMeta | null,
  pending: Blob[],
  chunks: Blob[],
): Promise<void> {
  if (!pending.length) return;
  const combined = new Blob(pending);
  pending.length = 0;
  chunks.push(combined);
  if (db && meta) await appendChunk(db, meta, combined);
}

async function readResponse(
  response: Response,
  db: IDBDatabase | null,
  meta: PartialMeta | null,
  chunks: Blob[],
  start: number,
  total: number,
  onProgress: ResumableDownloadOptions["onProgress"],
  signal: AbortSignal | undefined,
): Promise<number> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    const blob = new Blob([bytes]);
    chunks.push(blob);
    if (db && meta) await appendChunk(db, meta, blob);
    onProgress?.(start + bytes.byteLength, total);
    return start + bytes.byteLength;
  }
  const reader = response.body.getReader();
  const pending: Blob[] = [];
  let received = start;
  let pendingBytes = 0;
  let reported = start;
  const step = Math.max(256 * 1024, Math.floor(total * 0.01));
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException("下载已取消", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const blob = new Blob([value]);
      pending.push(blob);
      pendingBytes += blob.size;
      received += blob.size;
      if (pendingBytes >= CHUNK_BYTES) {
        await flush(db, meta, pending, chunks);
        pendingBytes = 0;
      }
      if (received - reported >= step) {
        reported = received;
        onProgress?.(received, total);
      }
    }
    await flush(db, meta, pending, chunks);
    onProgress?.(received, total);
    return received;
  } catch (error) {
    // 保留已持久化分块；未满 1 MiB 的尾部也尽量写入，供下次续传。
    try { await flush(db, meta, pending, chunks); } catch { /* 保留已写入部分 */ }
    throw error;
  }
}

async function runDownload(
  url: string,
  options: ResumableDownloadOptions,
  forceFull: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const db = await openDatabase();
  if (!db) return downloadWithoutResume(url, options, fetchImpl);
  await cleanupStalePartials(db);

  let meta = forceFull ? null : await readMeta(db, url);
  if (meta) {
    const sameVersion = (!options.expectedBytes || !meta.expectedBytes || meta.expectedBytes === options.expectedBytes)
      && (!options.expectedSha256 || !meta.sha256 || meta.sha256.toLowerCase() === options.expectedSha256.toLowerCase());
    const tooOld = Date.now() - (meta.updatedAt ?? 0) > STALE_MS;
    if (!sameVersion || tooOld) {
      await clearPartialDownload(url);
      meta = null;
    }
  }

  let chunks: Blob[] = [];
  if (meta?.received) {
    const existing = await readChunks(db, meta);
    if (!existing) {
      await clearPartialDownload(url);
      meta = null;
    } else {
      chunks = existing;
    }
  }
  if (!meta) {
    meta = {
      url,
      received: 0,
      chunkCount: 0,
      expectedBytes: options.expectedBytes,
      sha256: options.expectedSha256,
      updatedAt: Date.now(),
    };
    await writeMeta(db, meta);
  }

  const headers = new Headers();
  if (meta.received > 0) {
    headers.set("Range", `bytes=${meta.received}-`);
    if (meta.etag) headers.set("If-Range", meta.etag);
  }
  const response = await fetchImpl(url, {
    headers,
    cache: meta.received > 0 ? "no-store" : "default",
    signal: options.signal,
  });
  if (response.status === 416) {
    await clearPartialDownload(url);
    return runDownload(url, options, true);
  }
  if (!response.ok) throw new RuntimeAssetHttpError(response);

  const resumed = response.status === 206;
  if (resumed) {
    const contentRange = parseContentRange(response.headers.get("content-range"));
    if (!contentRange || contentRange.start !== meta.received) {
      await clearPartialDownload(url);
      return runDownload(url, options, true);
    }
  } else if (meta.received > 0) {
    // 服务端不支持 Range 或 If-Range 不匹配：丢弃旧分块，从完整响应重新开始。
    await clearPartialDownload(url);
    meta = {
      url,
      received: 0,
      chunkCount: 0,
      expectedBytes: options.expectedBytes,
      sha256: options.expectedSha256,
      updatedAt: Date.now(),
    };
    chunks = [];
    await writeMeta(db, meta);
  }

  meta.etag = response.headers.get("etag") ?? meta.etag;
  const total = options.expectedBytes || responseTotal(response, meta.total ?? 0);
  if (total) meta.total = total;
  await writeMeta(db, meta);
  options.onProgress?.(meta.received, total);

  await readResponse(response, db, meta, chunks, meta.received, total, options.onProgress, options.signal);

  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  if (options.expectedBytes && bytes.byteLength !== options.expectedBytes) {
    throw new IntegrityError(`运行时资源字节数不符（期望 ${options.expectedBytes}，实际 ${bytes.byteLength}）：${url}`);
  }
  if (options.expectedSha256 && SHA256_PATTERN.test(options.expectedSha256)) {
    const actual = await sha256Hex(bytes);
    if (actual !== options.expectedSha256.toLowerCase()) {
      throw new IntegrityError(`运行时资源 SHA-256 校验失败：${url}`);
    }
  }
  await clearPartialDownload(url);
  return bytes;
}

async function downloadWithoutResume(
  url: string,
  options: ResumableDownloadOptions,
  fetchImpl: typeof fetch,
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetchImpl(url, { cache: "default", signal: options.signal });
  if (!response.ok) throw new RuntimeAssetHttpError(response);
  const total = options.expectedBytes || responseTotal(response, 0);
  options.onProgress?.(0, total);
  const chunks: Blob[] = [];
  await readResponse(response, null, null, chunks, 0, total, options.onProgress, options.signal);
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  if (options.expectedBytes && bytes.byteLength !== options.expectedBytes) {
    throw new IntegrityError(`运行时资源字节数不符（期望 ${options.expectedBytes}，实际 ${bytes.byteLength}）：${url}`);
  }
  if (options.expectedSha256 && SHA256_PATTERN.test(options.expectedSha256)) {
    const actual = await sha256Hex(bytes);
    if (actual !== options.expectedSha256.toLowerCase()) {
      throw new IntegrityError(`运行时资源 SHA-256 校验失败：${url}`);
    }
  }
  return bytes;
}

/** 下载运行时工件；网络中断后下一次调用从 IndexedDB 中已持久化的偏移继续。 */
export function downloadResumable(
  url: string,
  options: ResumableDownloadOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const key = `${url}\u0000${options.expectedSha256 ?? ""}\u0000${options.expectedBytes ?? ""}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const task = (async () => {
    let integrityRetried = false;
    let networkRetried = false;
    for (;;) {
      try {
        return await runDownload(url, options, integrityRetried);
      } catch (error) {
        if (error instanceof IntegrityError && !integrityRetried) {
          integrityRetried = true;
          await clearPartialDownload(url);
          continue;
        }
        const transient = !(error instanceof RuntimeAssetHttpError)
          && !(error instanceof IntegrityError)
          && (error as { name?: string } | null)?.name !== "AbortError";
        if (transient && !networkRetried) {
          networkRetried = true;
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        throw error;
      }
    }
  })().finally(() => { inflight.delete(key); });
  inflight.set(key, task);
  return task;
}
