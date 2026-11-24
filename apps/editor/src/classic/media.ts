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

/** Editor previews may only load bytes already present in the local classic pack. */
export function resolveClassicPreviewMedia(doc: ClassicDocument, mediaId: string | undefined): string | null {
  if (!mediaId) return null;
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
    asset: media.mediaId,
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
