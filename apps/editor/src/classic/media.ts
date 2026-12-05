import type { LicenseEntry } from "../../../../src/lib/course-format";
import { nowIso, type ClassicDocument } from "./model";

export interface ClassicMediaUpload {
  mediaId: string;
  path: string;
  dataUrl: string;
  license: {
    asset?: string;
    pack?: string;
    license: string;
    author: string;
    source: string;
    evidence?: string;
  };
}

const PREVIEW_MEDIA_URL = /^(?:data:|blob:)/;
const MEDIA_PATH = /^(?:media|sounds)\//;
export const CLASSIC_MEDIA_DRAG_TYPE = "application/x-codequest-classic-media-id";

export function mediaIdForPath(path: string): string {
  return path.replace(MEDIA_PATH, "").replace(/\.[^.]+$/, "");
}

function mediaIdsIn(files: Record<string, string>): Set<string> {
  return new Set(Object.keys(files).filter((path) => MEDIA_PATH.test(path)).map(mediaIdForPath));
}

/** Returns the license covering this media id, preferring an asset-specific record over a pack one. */
export function classicMediaLicense(doc: ClassicDocument, path: string): LicenseEntry | null {
  const mediaId = mediaIdForPath(path);
  let packLicense: LicenseEntry | null = null;
  for (const [licensePath, raw] of Object.entries(doc.files)) {
    if (!licensePath.startsWith("licenses/")) continue;
    try {
      const entry = JSON.parse(raw) as LicenseEntry;
      if (entry.asset === mediaId) return entry;
      if (!packLicense && entry.pack && mediaId.startsWith(`${entry.pack}/`)) packLicense = entry;
    } catch { /* invalid licenses surface in the issue panel */ }
  }
  return packLicense;
}

export type ClassicMediaReference =
  | { kind: "speaker-portrait"; speakerId: string; name: string }
  | { kind: "dialogue-background"; dialogueId: string; title: string }
  | { kind: "dialogue-voice"; dialogueId: string; title: string; nodeId: string };

/** Lists authored references that would dangle if this media file were deleted. */
export function classicMediaReferences(doc: ClassicDocument, path: string): ClassicMediaReference[] {
  const mediaId = mediaIdForPath(path);
  const references: ClassicMediaReference[] = [];
  for (const speaker of doc.course.speakers) {
    if (speaker.portraitMediaId === mediaId) {
      references.push({ kind: "speaker-portrait", speakerId: speaker.id, name: speaker.name });
    }
  }
  for (const [dialogueId, dialogue] of Object.entries(doc.dialogues)) {
    if (dialogue.backgroundMediaId === mediaId) {
      references.push({ kind: "dialogue-background", dialogueId, title: dialogue.title || dialogueId });
    }
    for (const node of dialogue.nodes) {
      if (node.type === "line" && node.voiceMediaId === mediaId) {
        references.push({ kind: "dialogue-voice", dialogueId, title: dialogue.title || dialogueId, nodeId: node.id });
      }
    }
  }
  return references;
}

/** Approximate decoded byte size for a data URL, or raw text length for any other value. */
export function classicMediaSize(dataUrl: string): number {
  const match = /^data:[^;,]*;base64,(.*)$/s.exec(dataUrl);
  if (!match) return new TextEncoder().encode(dataUrl).byteLength;
  const base64 = match[1]!.replace(/\s/g, "");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
}

/**
 * Removes one built-in media file and any license/reference that only existed for it.
 * Duplicate files for the same media-id keep the references and shared license alive.
 */export function removeClassicMedia(doc: ClassicDocument, path: string): ClassicDocument {
  if (!MEDIA_PATH.test(path) || typeof doc.files[path] !== "string") return doc;
  const mediaId = mediaIdForPath(path);
  const files = { ...doc.files };
  delete files[path];

  const remainingIds = mediaIdsIn(files);
  const stillAvailable = remainingIds.has(mediaId);

  for (const [licensePath, raw] of Object.entries(files)) {
    if (!licensePath.startsWith("licenses/")) continue;
    let entry: LicenseEntry;
    try { entry = JSON.parse(raw) as LicenseEntry; } catch { continue; }
    const coveredDeleted = entry.asset === mediaId || Boolean(entry.pack && mediaId.startsWith(`${entry.pack}/`));
    if (!coveredDeleted) continue;
    const coversRemaining = [...remainingIds].some((id) =>
      entry.asset === id || Boolean(entry.pack && id.startsWith(`${entry.pack}/`)));
    if (!coversRemaining) delete files[licensePath];
  }

  if (stillAvailable) {
    return { ...doc, files, course: { ...doc.course, updatedAt: nowIso() } };
  }

  const speakers = doc.course.speakers.map((speaker) => {
    if (speaker.portraitMediaId !== mediaId) return speaker;
    const { portraitMediaId: _portrait, ...rest } = speaker;
    return rest;
  });
  const dialogues = Object.fromEntries(Object.entries(doc.dialogues).map(([dialogueId, dialogue]) => {
    const nodes = dialogue.nodes.map((node) => {
      if (node.type !== "line" || node.voiceMediaId !== mediaId) return node;
      const { voiceMediaId: _voice, ...rest } = node;
      return rest;
    });
    const next = { ...dialogue, nodes };
    if (dialogue.backgroundMediaId === mediaId) delete next.backgroundMediaId;
    return [dialogueId, next];
  }));
  return {
    ...doc,
    files,
    course: { ...doc.course, speakers, updatedAt: nowIso() },
    dialogues,
  };
}

export interface ClassicMediaEdit {
  /** New media id; pass the current id to edit only the license. */
  mediaId: string;
  license: string;
  author: string;
  source: string;
  evidence?: string;
}

export type ClassicMediaEditIssue = "invalid" | "conflict";

const MEDIA_ID_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,199}$/;

function licenseIdFor(mediaId: string): string {
  return `lic-${mediaId.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}`;
}

function extensionOf(path: string): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  return dot > slash ? path.slice(dot) : "";
}

/** Keeps the media/sounds directory and extension while replacing the media id. */
export function classicMediaPathForId(path: string, mediaId: string): string {
  const directory = path.startsWith("sounds/") ? "sounds/" : "media/";
  return `${directory}${mediaId}${extensionOf(path)}`;
}

/** Validates a rename before touching the document; null means the new id is usable. */
export function classicMediaEditIssue(doc: ClassicDocument, path: string, nextMediaId: string): ClassicMediaEditIssue | null {
  const mediaId = nextMediaId.trim();
  if (!MEDIA_ID_PATTERN.test(mediaId) || mediaId.split("/").some((part) => !part || part === "." || part === "..")) return "invalid";
  const oldMediaId = mediaIdForPath(path);
  if (mediaId === oldMediaId) return null;
  const conflict = Object.keys(doc.files).some((candidate) =>
    candidate !== path && MEDIA_PATH.test(candidate) && mediaIdForPath(candidate) === mediaId);
  return conflict ? "conflict" : null;
}

function rewriteMediaReferences(doc: ClassicDocument, from: string, to: string): ClassicDocument {
  const speakers = doc.course.speakers.map((speaker) =>
    speaker.portraitMediaId === from ? { ...speaker, portraitMediaId: to } : speaker);
  const dialogues = Object.fromEntries(Object.entries(doc.dialogues).map(([dialogueId, dialogue]) => {
    const nodes = dialogue.nodes.map((node) =>
      node.type === "line" && node.voiceMediaId === from ? { ...node, voiceMediaId: to } : node);
    const next = { ...dialogue, nodes };
    if (dialogue.backgroundMediaId === from) next.backgroundMediaId = to;
    return [dialogueId, next];
  }));
  return { ...doc, course: { ...doc.course, speakers, updatedAt: nowIso() }, dialogues };
}

/** Creates or replaces the asset-specific license record for one media file. */
export function updateClassicMediaLicense(doc: ClassicDocument, path: string, edit: Omit<ClassicMediaEdit, "mediaId">): ClassicDocument {
  const mediaId = mediaIdForPath(path);
  const files = { ...doc.files };
  let updated = false;
  for (const [licensePath, raw] of Object.entries(files)) {
    if (!licensePath.startsWith("licenses/")) continue;
    let entry: LicenseEntry;
    try { entry = JSON.parse(raw) as LicenseEntry; } catch { continue; }
    if (entry.asset !== mediaId) continue;
    const { evidence: _oldEvidence, ...rest } = entry;
    files[licensePath] = JSON.stringify({
      ...rest, license: edit.license, author: edit.author, source: edit.source,
      ...(edit.evidence ? { evidence: edit.evidence } : {}),
    }, null, 2);
    updated = true;
  }
  if (!updated) {
    const licenseId = licenseIdFor(mediaId);
    files[`licenses/${licenseId}.json`] = JSON.stringify({
      schemaVersion: 1, id: licenseId, asset: mediaId,
      license: edit.license, author: edit.author, source: edit.source,
      ...(edit.evidence ? { evidence: edit.evidence } : {}),
      registeredAt: nowIso(),
    }, null, 2);
  }
  return { ...doc, files, course: { ...doc.course, updatedAt: nowIso() } };
}

/**
 * Renames a built-in media id (moving its path and license) and updates every authored reference.
 * License edits are applied in the same pass so a single dialog can save both.
 */
export function editClassicMedia(doc: ClassicDocument, path: string, edit: ClassicMediaEdit): ClassicDocument {
  if (classicMediaEditIssue(doc, path, edit.mediaId)) return doc;
  const oldMediaId = mediaIdForPath(path);
  const mediaId = edit.mediaId.trim();
  let next = doc;
  let nextPath = path;

  if (mediaId !== oldMediaId) {
    nextPath = classicMediaPathForId(path, mediaId);
    const files = { ...next.files };
    const bytes = files[path]!;
    delete files[path];
    files[nextPath] = bytes;

    let movedLicense: { path: string; entry: LicenseEntry } | null = null;
    let packLicense: LicenseEntry | null = null;
    for (const [licensePath, raw] of Object.entries(next.files)) {
      if (!licensePath.startsWith("licenses/")) continue;
      let entry: LicenseEntry;
      try { entry = JSON.parse(raw) as LicenseEntry; } catch { continue; }
      if (entry.asset === oldMediaId) {
        if (!movedLicense) movedLicense = { path: licensePath, entry };
      } else if (!packLicense && entry.pack
        && oldMediaId.startsWith(`${entry.pack}/`) && !mediaId.startsWith(`${entry.pack}/`)) {
        packLicense = entry;
      }
    }

    const nextLicenseId = licenseIdFor(mediaId);
    const nextLicensePath = `licenses/${nextLicenseId}.json`;
    if (movedLicense) {
      delete files[movedLicense.path];
      files[nextLicensePath] = JSON.stringify({ ...movedLicense.entry, id: nextLicenseId, asset: mediaId }, null, 2);
    } else if (packLicense) {
      const { pack: _pack, ...rest } = packLicense;
      files[nextLicensePath] = JSON.stringify({ ...rest, id: nextLicenseId, asset: mediaId }, null, 2);
    }
    next = rewriteMediaReferences({ ...next, files }, oldMediaId, mediaId);
  }

  return updateClassicMediaLicense(next, nextPath, edit);
}

/** Editor previews may only load bytes already present in the local classic pack. */
export function resolveClassicPreviewMedia(doc: ClassicDocument, mediaId: string | undefined): string | null {  if (!mediaId) return null;
  const value = mediaId.trim();
  if (!value) return null;
  const candidates = [value, `media/${value}`, `sounds/${value}`];
  for (const ext of [".png", ".webp", ".jpg", ".jpeg", ".svg", ".gif", ".mp3", ".ogg", ".wav", ".webm", ".m4a"]) {
    candidates.push(`media/${value}${ext}`, `sounds/${value}${ext}`);
  }
  for (const path of candidates) {
    const file = doc.files[path];
    if (typeof file === "string" && PREVIEW_MEDIA_URL.test(file)) return file;
  }
  return null;
}

export function addClassicMedia(doc: ClassicDocument, media: ClassicMediaUpload): ClassicDocument {
  const licenseId = `lic-${media.mediaId.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}`;
  const licenseEntry: LicenseEntry = {
    schemaVersion: 1,
    id: licenseId,
    ...(media.license.pack ? { pack: media.license.pack } : { asset: media.mediaId }),
    license: media.license.license,
    author: media.license.author,
    source: media.license.source,
    ...(media.license.evidence ? { evidence: media.license.evidence } : {}),
    registeredAt: nowIso(),
  };
  return {
    ...doc,
    files: {
      ...doc.files,
      [media.path]: media.dataUrl,
      [`licenses/${licenseId}.json`]: JSON.stringify(licenseEntry, null, 2),
    },
    course: { ...doc.course, updatedAt: nowIso() },
  };
}
