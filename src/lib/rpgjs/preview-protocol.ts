/**
 * Editor → learner RPGJS preview handshake.
 *
 * The editor never rebuilds the student UI. It posts the local draft bundle and
 * media data URLs to the real learner course view in an iframe. This protocol
 * carries plain data only; functions never cross the window boundary.
 */
export const RPGJS_PREVIEW_VERSION = 1;
export const RPGJS_PREVIEW_READY = "codequest:rpgjs-preview:ready";
export const RPGJS_PREVIEW_DOCUMENT = "codequest:rpgjs-preview:document";

export interface RpgjsPreviewReadyMessage {
  type: typeof RPGJS_PREVIEW_READY;
  v: typeof RPGJS_PREVIEW_VERSION;
}

export interface RpgjsPreviewDocumentMessage {
  type: typeof RPGJS_PREVIEW_DOCUMENT;
  v: typeof RPGJS_PREVIEW_VERSION;
  /** Editor draft bundle: project.json + maps + tilesets + text files. */
  bundle: unknown;
  /** mediaId → data URL, so the learner iframe never fetches editor endpoints. */
  media: Record<string, string>;
}

export type RpgjsPreviewMessage = RpgjsPreviewReadyMessage | RpgjsPreviewDocumentMessage;

export function isRpgjsPreviewMessage(value: unknown): value is RpgjsPreviewMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.v !== RPGJS_PREVIEW_VERSION) return false;
  if (record.type === RPGJS_PREVIEW_READY) return true;
  if (record.type !== RPGJS_PREVIEW_DOCUMENT) return false;
  if (!record.bundle || typeof record.bundle !== "object" || Array.isArray(record.bundle)) return false;
  if (!record.media || typeof record.media !== "object" || Array.isArray(record.media)) return false;
  return Object.values(record.media as Record<string, unknown>).every((item) => typeof item === "string");
}
