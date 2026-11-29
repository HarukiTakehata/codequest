import { useEffect, useState } from "react";
import { mediaUrl, type MediaCache } from "../model/media";
import type { EditorBundle } from "../model/types";

const cache = new Map<string, HTMLImageElement>();

/** Only tilesheet images referenced by this course are requested; the full media index is never bundled. */
export function useMediaImages(bundle: EditorBundle, media: MediaCache | null): Record<string, HTMLImageElement | undefined> {
  const [images, setImages] = useState<Record<string, HTMLImageElement | undefined>>({});
  useEffect(() => {
    if (!media || typeof Image === "undefined") return;
    let alive = true;
    const mediaIds = new Set(Object.values(bundle.tilesets).map((tileset) => tileset.imageMediaId).filter((id): id is string => Boolean(id)));
    for (const mediaId of mediaIds) {
      if (images[mediaId]) continue;
      const asset = media.byId.get(mediaId);
      if (!asset || !asset.mime.startsWith("image/")) continue;
      let image = cache.get(mediaId);
      if (!image) {
        image = new Image();
        image.decoding = "async";
        image.src = mediaUrl(asset.path, document.baseURI);
        cache.set(mediaId, image);
      }
      const loaded = image;
      if (loaded.complete) {
        if (alive) setImages((current) => ({ ...current, [mediaId]: loaded }));
      } else {
        loaded.addEventListener("load", () => { if (alive) setImages((current) => ({ ...current, [mediaId]: loaded })); }, { once: true });
      }
    }
    return () => { alive = false; };
  }, [bundle.tilesets, media, images]);
  return images;
}
