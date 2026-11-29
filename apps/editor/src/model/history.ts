import { HISTORY_LIMIT, type HistoryEntry, type Patch } from "./types";

/** Single source of truth in `model/types.ts`; re-exported for history consumers. */
export type { Patch, PatchOp } from "./types";

/** Path segments are URI-encoded so keys like `events/npc.json` stay one segment. */
export function pathOf(...segments: Array<string | number>): string {
  return "/" + segments.map((segment) => encodeURIComponent(String(segment))).join("/");
}

function decode(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

export function resolveParent<T>(root: T, path: string): { parent: any; key: string | number } {
  const segments = path.split("/").filter(Boolean).map(decode);
  if (segments.length === 0) throw new Error("empty patch path");
  let current: any = root;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    current = Array.isArray(current) ? current[Number(segment)] : current?.[segment];
    if (current === undefined || current === null) throw new Error(`patch path not found: ${path}`);
  }
  const last = segments[segments.length - 1];
  return { parent: current, key: Array.isArray(current) ? Number(last) : last };
}

export function readAtPath<T>(root: T, path: string): unknown {
  const { parent, key } = resolveParent(root, path);
  return parent[key];
}

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)) as T;
}

/** Key patches point at the property itself; `key` can override URI-decoded segments. */
function resolveKeyTarget<T>(root: T, patch: Patch): { parent: any; key: string | number } {
  const resolved = resolveParent(root, patch.path);
  return patch.key === undefined ? resolved : { parent: resolved.parent, key: patch.key };
}

export function applyPatches<T>(root: T, patches: readonly Patch[]): T {
  const next = clone(root);
  for (const patch of patches) {
    if (patch.op === "removeKey" || patch.op === "restoreKey") {
      const { parent, key } = resolveKeyTarget(next, patch);
      if (Array.isArray(parent) || parent === null || typeof parent !== "object") {
        throw new Error(`${patch.op} requires an object: ${patch.path}`);
      }
      if (patch.op === "removeKey") delete parent[key];
      else parent[key] = clone(patch.after);
      continue;
    }
    const { parent, key } = resolveParent(next, patch.path);
    if (patch.op === "replace") parent[key] = clone(patch.after);
    else if (patch.op === "insert") {
      if (!Array.isArray(parent)) throw new Error(`insert requires an array: ${patch.path}`);
      parent.splice(Number(key), 0, clone(patch.after));
    } else {
      if (!Array.isArray(parent)) throw new Error(`remove requires an array: ${patch.path}`);
      parent.splice(Number(key), 1);
    }
  }
  return next;
}

export function invertPatches(patches: readonly Patch[]): Patch[] {
  return [...patches].reverse().map((patch) => {
    if (patch.op === "replace") return { ...patch, before: patch.after, after: patch.before };
    if (patch.op === "insert") return { op: "remove", path: patch.path, before: patch.after };
    if (patch.op === "removeKey") return { op: "restoreKey", path: patch.path, key: patch.key, after: patch.before };
    if (patch.op === "restoreKey") return { op: "removeKey", path: patch.path, key: patch.key, before: patch.after };
    return { op: "insert", path: patch.path, after: patch.before };
  });
}

/** Capture a property deletion, including `undefined` values and empty objects. */
export function removeKeyPatch<T>(root: T, path: string, key?: string | number): Patch {
  const resolved = resolveParent(root, path);
  const actualKey = key ?? resolved.key;
  return { op: "removeKey", path, key: actualKey, before: clone(resolved.parent[actualKey]) };
}

export function replacePatch<T>(root: T, path: string, after: unknown): Patch {
  const { parent, key } = resolveParent(root, path);
  // A key that did not exist before must disappear again on undo; a plain replace
  // would only write `undefined` and leave a poisoned file entry behind.
  if (parent && typeof parent === "object" && !Array.isArray(parent) && !Object.prototype.hasOwnProperty.call(parent, key)) {
    return { op: "restoreKey", path, key, after: clone(after) };
  }
  return { op: "replace", path, before: clone(parent[key]), after: clone(after) };
}

export interface HistoryState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const emptyHistory = (): HistoryState => ({ past: [], future: [] });

/**
 * Commit patches to history. `mergeKey` folds consecutive commits into one entry,
 * e.g. every cell of one brush stroke or every keystroke of one field session.
 */
export function commitHistory(state: HistoryState, label: string, patches: readonly Patch[], mergeKey?: string): HistoryState {
  if (patches.length === 0) return state;
  const past = state.past.slice();
  const last = past[past.length - 1];
  if (mergeKey && last?.mergeKey === mergeKey) {
    past[past.length - 1] = { ...last, patches: [...last.patches, ...patches.map((patch) => clone(patch))] };
  } else {
    past.push({ label, mergeKey, patches: patches.map((patch) => clone(patch)) });
  }
  while (past.length > HISTORY_LIMIT) past.shift();
  return { past, future: [] };
}

export function undo<T>(state: HistoryState, root: T): { state: HistoryState; root: T } {
  const entry = state.past[state.past.length - 1];
  if (!entry) return { state, root };
  return {
    state: { past: state.past.slice(0, -1), future: [...state.future, entry] },
    root: applyPatches(root, invertPatches(entry.patches)),
  };
}

export function redo<T>(state: HistoryState, root: T): { state: HistoryState; root: T } {
  const entry = state.future[state.future.length - 1];
  if (!entry) return { state, root };
  return {
    state: { past: [...state.past, entry].slice(-HISTORY_LIMIT), future: state.future.slice(0, -1) },
    root: applyPatches(root, entry.patches),
  };
}

/** Deep-compare helper for tests and "did this command change anything" checks. */
export function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
