const IMAGE_EXTS = [".png", ".webp", ".jpg", ".jpeg", ".svg", ".gif"];
const AUDIO_EXTS = [".mp3", ".ogg", ".wav", ".webm", ".m4a"];

export { IMAGE_EXTS, AUDIO_EXTS };

function encodePackagePath(courseId: string, path: string): string {
  return `/api/v1/courses/${encodeURIComponent(courseId)}/files/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Resolve a dialogue media-id without requesting candidate files that do not exist.
 * New servers provide exact package paths; the extension probe remains only for old servers.
 */
export function resolveClassicMediaCandidates(
  courseId: string,
  mediaId: string,
  exts: string[],
  mediaPaths?: Record<string, string[]>,
): string[] {
  const value = mediaId.trim();
  if (!value) return [];
  // classic 媒体只允许包内文件；外部热链会被 CSP 拒绝并产生控制台错误。
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return [];

  if (mediaPaths) {
    return (mediaPaths[value] ?? [])
      .filter((path) => exts.includes(path.slice(path.lastIndexOf(".")).toLowerCase()))
      .map((path) => encodePackagePath(courseId, path));
  }

  if (/\.[a-z0-9]+$/i.test(value)) {
    const path = value.startsWith("media/") || value.startsWith("sounds/") ? value : `media/${value}`;
    return [encodePackagePath(courseId, path)];
  }
  const base = exts.includes(".ogg") || exts.includes(".mp3") ? ["sounds", "media"] : ["media", "sounds"];
  return base.flatMap((dir) => exts.map((ext) => encodePackagePath(courseId, `${dir}/${value}${ext}`)));
}
