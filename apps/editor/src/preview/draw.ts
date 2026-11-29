/** Canvas drawing for local preview. Uses the editor's real tileset images; no server calls. */
import { PLACEHOLDER_TILES } from "../map-model";
import { safeTiles } from "../model/normalize";
import { isTileRef, type Cell, type EditorBundle, type EditorMap, type TileRef } from "../model/types";
import type { PreviewPlayer } from "./engine";

type Images = Record<string, HTMLImageElement | undefined>;

function drawTile(context: CanvasRenderingContext2D, bundle: EditorBundle, map: EditorMap, images: Images, cell: Cell | undefined, left: number, top: number): void {
  if (!isTileRef(cell)) return;
  const tileRef: TileRef = cell;
  const placeholder = PLACEHOLDER_TILES.find((item) => String(item.gid) === tileRef.tileKey && tileRef.tilesetId === "placeholder");
  if (placeholder) {
    context.fillStyle = placeholder.color;
    context.fillRect(left, top, map.tileWidth, map.tileHeight);
    context.fillStyle = placeholder.accent;
    context.fillRect(left + 4, top + 6, map.tileWidth - 8, 3);
    context.fillRect(left + 6, top + map.tileHeight - 8, map.tileWidth - 12, 2);
    return;
  }
  const tileset = bundle.tilesets[tileRef.tilesetId];
  const tile = safeTiles(tileset).find((item) => item.tileKey === tileRef.tileKey);
  const image = tileset?.imageMediaId ? images[tileset.imageMediaId] : undefined;
  if (tile && image?.complete && image.naturalWidth > 0) {
    context.drawImage(image, tile.x, tile.y, tileset.tileWidth, tileset.tileHeight, left, top, map.tileWidth, map.tileHeight);
  } else {
    context.fillStyle = "#64748b";
    context.fillRect(left, top, map.tileWidth, map.tileHeight);
  }
}

export function paintPreview(
  context: CanvasRenderingContext2D, bundle: EditorBundle, map: EditorMap, images: Images,
  player: PreviewPlayer, showCollision: boolean, blocked: Set<string>,
): void {
  const { tileWidth: tw, tileHeight: th, width, height } = map;
  context.clearRect(0, 0, width * tw, height * th);
  context.imageSmoothingEnabled = false;
  for (const layer of map.layers) {
    if (layer.kind !== "tiles" || !layer.visible) continue;
    context.save();
    context.globalAlpha = layer.opacity;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) drawTile(context, bundle, map, images, layer.data[y * width + x], x * tw, y * th);
    }
    context.restore();
  }
  for (const object of map.objects) {
    if (object.kind !== "zone") continue;
    context.fillStyle = "rgba(101, 84, 192, .14)";
    context.fillRect(object.x * tw, object.y * th, (object.width ?? 1) * tw, (object.height ?? 1) * th);
    context.strokeStyle = "rgba(101, 84, 192, .6)";
    context.strokeRect(object.x * tw + 1, object.y * th + 1, (object.width ?? 1) * tw - 2, (object.height ?? 1) * th - 2);
  }
  for (const object of map.objects) {
    if (object.kind !== "point") continue;
    context.beginPath();
    context.arc((object.x + 0.5) * tw, (object.y + 0.5) * th, Math.max(7, tw * .28), 0, Math.PI * 2);
    context.fillStyle = "#7c5ce0";
    context.fill();
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.stroke();
  }
  if (showCollision) {
    context.fillStyle = "rgba(200, 50, 70, .36)";
    for (const key of blocked) {
      const [x, y] = key.split(",").map(Number);
      context.fillRect(x * tw, y * th, tw, th);
    }
  }
  const cx = (player.x + .5) * tw;
  const cy = (player.y + .5) * th;
  const radius = Math.max(8, Math.min(tw * .36, 14));
  context.beginPath();
  context.arc(cx, cy, radius, 0, Math.PI * 2);
  context.fillStyle = "#f0b429";
  context.fill();
  context.strokeStyle = "#0d5c3f";
  context.lineWidth = 3;
  context.stroke();
  const dirs = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;
  const [dx, dy] = dirs[player.direction];
  context.beginPath();
  context.arc(cx + dx * radius * .55, cy + dy * radius * .55, 3, 0, Math.PI * 2);
  context.fillStyle = "#0d5c3f";
  context.fill();
}
