/**
 * Editor → learner preview handshake.
 *
 * The editor serializes its local classic pack and posts it to the real learner
 * player in an iframe. This protocol is intentionally data-only: no callbacks or
 * functions cross the window boundary, so the learner page can parse a fresh copy
 * of the same `classic/*` package format used by published courses.
 */
export const CLASSIC_PREVIEW_VERSION = 1;
export const CLASSIC_PREVIEW_READY = "codequest:classic-preview:ready";
export const CLASSIC_PREVIEW_DOCUMENT = "codequest:classic-preview:document";
export const CLASSIC_PREVIEW_NAVIGATE = "codequest:classic-preview:navigate";

export interface ClassicPreviewReadyMessage {
  type: typeof CLASSIC_PREVIEW_READY;
  v: typeof CLASSIC_PREVIEW_VERSION;
}

export interface ClassicPreviewDocumentMessage {
  type: typeof CLASSIC_PREVIEW_DOCUMENT;
  v: typeof CLASSIC_PREVIEW_VERSION;
  /** Serialized classic pack, including draft media as data URLs. */
  files: Record<string, string>;
  /** Requested level; the player falls back to the first valid level. */
  levelId?: string;
  /** Event-flow preview override. */
  dialogueId?: string;
  /** Start playback from this node instead of the dialogue's startNodeId. */
  nodeId?: string;
  dialogueRun?: number;
}

export interface ClassicPreviewNavigateMessage {
  type: typeof CLASSIC_PREVIEW_NAVIGATE;
  v: typeof CLASSIC_PREVIEW_VERSION;
  levelId: string;
}

export type ClassicPreviewMessage =
  | ClassicPreviewReadyMessage
  | ClassicPreviewDocumentMessage
  | ClassicPreviewNavigateMessage;

export function isClassicPreviewMessage(value: unknown): value is ClassicPreviewMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.v !== CLASSIC_PREVIEW_VERSION) return false;
  if (record.type === CLASSIC_PREVIEW_READY) return true;
  if (record.type === CLASSIC_PREVIEW_NAVIGATE) return typeof record.levelId === "string";
  if (record.type !== CLASSIC_PREVIEW_DOCUMENT) return false;
  if (!record.files || typeof record.files !== "object" || Array.isArray(record.files)) return false;
  if (record.nodeId !== undefined && typeof record.nodeId !== "string") return false;
  return Object.values(record.files as Record<string, unknown>).every((item) => typeof item === "string");
}
