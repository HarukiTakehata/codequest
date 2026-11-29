import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "@codequest/i18n";
import { canvasPalette, type Theme } from "../theme/theme";
import { PLACEHOLDER_TILES, lineCells } from "../map-model";
import { blockedCells, objectAt } from "../model/map-ops";
import { drawableTile, safeTiles } from "../model/normalize";
import { isTileRef, type Cell, type EditorBundle, type EditorMap, type EditorTool, type TileRef } from "../model/types";

export interface CanvasCell { x: number; y: number }

interface MapCanvasProps {
  map: EditorMap;
  bundle: EditorBundle;
  tool: EditorTool;
  activeLayerId: string;
  selectedTile: TileRef | null;
  selectedObjectId: string | null;
  cursor: CanvasCell;
  zoom: number;
  grid: boolean;
  lockedLayerIds: string[];
  images: Record<string, HTMLImageElement | undefined>;
  theme: Theme;
  onStroke: (cells: CanvasCell[], erase: boolean, strokeId: string) => void;
  onAssetDrop: (assetId: string, cell: CanvasCell) => void;
  onRectangle: (start: CanvasCell, end: CanvasCell, erase: boolean) => void;
  onFill: (cell: CanvasCell, erase: boolean) => void;
  onPlace: (cell: CanvasCell) => void;
  onZone: (start: CanvasCell, end: CanvasCell) => void;
  onSelect: (cell: CanvasCell) => void;
  onDelete: (cell: CanvasCell) => void;
  onCursor: (cell: CanvasCell) => void;
  onStatus: (text: string) => void;
}

interface Stroke { cells: CanvasCell[]; erase: boolean; last: CanvasCell; id: string }

function keyOf(cell: CanvasCell): string { return `${cell.x},${cell.y}`; }

export function MapCanvas({
  map, bundle, tool, activeLayerId, selectedTile, selectedObjectId, cursor, zoom, grid, lockedLayerIds, images, theme,
  onStroke, onRectangle, onFill, onAssetDrop, onPlace, onZone, onSelect, onDelete, onCursor, onStatus,
}: MapCanvasProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const rectRef = useRef<{ start: CanvasCell; end: CanvasCell } | null>(null);
  const [hover, setHover] = useState<CanvasCell | null>(null);
  const [strokePreview, setStrokePreview] = useState<CanvasCell[]>([]);
  const [rectPreview, setRectPreview] = useState<{ start: CanvasCell; end: CanvasCell } | null>(null);
  const pixelWidth = map.width * map.tileWidth;
  const pixelHeight = map.height * map.tileHeight;
  const blocked = blockedCells(bundle, map);
  const blockedKeys = new Set(blocked.map(keyOf));
  const isStartMap = bundle.project.start.mapId === map.id;
  const spawn = bundle.project.start.spawn;
  const palette = canvasPalette(theme);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.imageSmoothingEnabled = false;

    const drawTile = (value: Cell | undefined, left: number, top: number) => {
      const cell = drawableTile(value);
      if (!cell) return;
      const placeholder = PLACEHOLDER_TILES.find((item) => String(item.gid) === cell.tileKey && cell.tilesetId === "placeholder");
      if (placeholder) {
        context.fillStyle = placeholder.color;
        context.fillRect(left, top, map.tileWidth, map.tileHeight);
        context.fillStyle = placeholder.accent;
        const size = map.tileWidth;
        if (placeholder.gid === 1) {
          for (let offset = 6; offset < size; offset += 9) {
            context.fillRect(left + offset, top + 8 + (offset % 3), 2, 5);
            context.fillRect(left + offset + 3, top + 20, 2, 4);
          }
        } else if (placeholder.gid === 2) {
          context.fillRect(left + 4, top + 10, size - 8, 2);
          context.fillRect(left + 8, top + 21, size - 12, 2);
        } else if (placeholder.gid === 3) {
          context.fillRect(left + 4, top + 5, 10, 2);
          context.fillRect(left + 18, top + 14, 9, 2);
          context.fillRect(left + 6, top + 24, 12, 2);
        } else {
          context.fillRect(left + 5, top + 3, 2, size - 6);
          context.fillRect(left + 16, top + 3, 2, size - 6);
          context.fillRect(left + 27, top + 3, 2, size - 6);
        }
        return;
      }
      const tileset = bundle.tilesets[cell.tilesetId];
      const tile = safeTiles(tileset).find((item) => item.tileKey === cell.tileKey);
      const image = tileset?.imageMediaId ? images[tileset.imageMediaId] : undefined;
      if (tile && image && image.complete && image.naturalWidth > 0) {
        context.drawImage(image, tile.x, tile.y, tileset.tileWidth, tileset.tileHeight, left, top, map.tileWidth, map.tileHeight);
      } else {
        context.fillStyle = cell.tilesetId.includes("town") ? (theme === "dark" ? "#5a7d4d" : "#8fb877") : palette.emptyTile;
        context.fillRect(left, top, map.tileWidth, map.tileHeight);
        context.fillStyle = "rgba(0,0,0,.18)";
        context.fillRect(left + 2, top + 2, map.tileWidth - 4, map.tileHeight - 4);
      }
    };

    for (const layer of map.layers) {
      if (!layer.visible || layer.kind !== "tiles") continue;
      context.save();
      context.globalAlpha = layer.opacity;
      for (let y = 0; y < map.height; y += 1) {
        for (let x = 0; x < map.width; x += 1) drawTile(layer.data[y * map.width + x], x * map.tileWidth, y * map.tileHeight);
      }
      context.restore();
    }

    if (grid) {
      context.strokeStyle = palette.grid;
      context.lineWidth = 1;
      context.beginPath();
      for (let x = 0; x <= map.width; x += 1) {
        context.moveTo(x * map.tileWidth + 0.5, 0);
        context.lineTo(x * map.tileWidth + 0.5, pixelHeight);
      }
      for (let y = 0; y <= map.height; y += 1) {
        context.moveTo(0, y * map.tileHeight + 0.5);
        context.lineTo(pixelWidth, y * map.tileHeight + 0.5);
      }
      context.stroke();
    }

    for (const key of blockedKeys) {
      const [x, y] = key.split(",").map(Number);
      const left = x * map.tileWidth;
      const top = y * map.tileHeight;
      context.fillStyle = palette.blockedFill;
      context.fillRect(left, top, map.tileWidth, map.tileHeight);
      context.strokeStyle = palette.blockedLine;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(left + 3, top + map.tileHeight - 3);
      context.lineTo(left + map.tileWidth - 3, top + 3);
      context.stroke();
    }
    for (const layer of map.layers.filter((item) => item.kind === "tiles")) {
      for (let y = 0; y < map.height; y += 1) {
        for (let x = 0; x < map.width; x += 1) {
          if (!layer.visible) continue;
          const cell = layer.data[y * map.width + x];
          if (!isTileRef(cell) || !safeTiles(bundle.tilesets[cell.tilesetId]).some((tile) => tile.tileKey === cell.tileKey && tile.collision)) continue;
          context.strokeStyle = "rgba(151, 35, 51, 0.75)";
          context.setLineDash([3, 2]);
          context.strokeRect(x * map.tileWidth + 2, y * map.tileHeight + 2, map.tileWidth - 4, map.tileHeight - 4);
          context.setLineDash([]);
        }
      }
    }

    map.objects.forEach((object, index) => {
      if (object.kind === "zone") {
        const left = object.x * map.tileWidth;
        const top = object.y * map.tileHeight;
        const width = (object.width ?? 1) * map.tileWidth;
        const height = (object.height ?? 1) * map.tileHeight;
        context.fillStyle = object.id === selectedObjectId ? "rgba(240, 180, 41, 0.32)" : "rgba(101, 84, 192, 0.18)";
        context.fillRect(left, top, width, height);
        context.strokeStyle = object.id === selectedObjectId ? "#a46b00" : "#6554c0";
        context.lineWidth = 2;
        context.strokeRect(left + 1, top + 1, width - 2, height - 2);
        return;
      }
      const centerX = (object.x + 0.5) * map.tileWidth;
      const centerY = (object.y + 0.5) * map.tileHeight;
      const radius = Math.max(8, Math.min(12, map.tileWidth * 0.3));
      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.fillStyle = object.id === selectedObjectId ? "#f0b429" : "#6554c0";
      context.fill();
      context.strokeStyle = "#ffffff";
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = "#ffffff";
      context.font = "700 11px ui-sans-serif, system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(String(index + 1), centerX, centerY + 0.5);
    });

    if (isStartMap) {
      const centerX = (spawn.x + 0.5) * map.tileWidth;
      const centerY = (spawn.y + 0.5) * map.tileHeight;
      context.strokeStyle = "#16855b";
      context.fillStyle = "rgba(22, 133, 91, 0.35)";
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(centerX, centerY - 12);
      context.lineTo(centerX + 12, centerY);
      context.lineTo(centerX, centerY + 12);
      context.lineTo(centerX - 12, centerY);
      context.closePath();
      context.fill();
      context.stroke();
      context.fillStyle = "#0d5c3f";
      context.font = "700 10px ui-sans-serif, system-ui, sans-serif";
      context.textAlign = "center";
      context.fillText("S", centerX, centerY + 3);
    }

    if (strokePreview.length) {
      context.fillStyle = tool === "eraser" || tool === "collision" ? "rgba(200, 70, 91, 0.3)" : "rgba(70, 70, 189, 0.3)";
      for (const cell of strokePreview) context.fillRect(cell.x * map.tileWidth, cell.y * map.tileHeight, map.tileWidth, map.tileHeight);
    }
    if (rectPreview) {
      const left = Math.min(rectPreview.start.x, rectPreview.end.x) * map.tileWidth;
      const top = Math.min(rectPreview.start.y, rectPreview.end.y) * map.tileHeight;
      const width = (Math.abs(rectPreview.start.x - rectPreview.end.x) + 1) * map.tileWidth;
      const height = (Math.abs(rectPreview.start.y - rectPreview.end.y) + 1) * map.tileHeight;
      context.fillStyle = tool === "zone" ? "rgba(91, 91, 214, 0.22)" : "rgba(70, 70, 189, 0.18)";
      context.fillRect(left, top, width, height);
      context.strokeStyle = "#4646bd";
      context.lineWidth = 2;
      context.strokeRect(left + 1, top + 1, width - 2, height - 2);
    }
    if (hover) {
      if (tool === "brush" && selectedTile && !lockedLayerIds.includes(activeLayerId)) {
        context.globalAlpha = 0.3;
        drawTile(selectedTile, hover.x * map.tileWidth, hover.y * map.tileHeight);
        context.globalAlpha = 1;
      }
      context.strokeStyle = tool === "eraser" || tool === "collision" ? "#c8465b" : "#4646bd";
      context.lineWidth = 2;
      context.strokeRect(hover.x * map.tileWidth + 1, hover.y * map.tileHeight + 1, map.tileWidth - 2, map.tileHeight - 2);
    }
    context.strokeStyle = "#0d5c3f";
    context.lineWidth = 2;
    context.strokeRect(cursor.x * map.tileWidth + 1, cursor.y * map.tileHeight + 1, map.tileWidth - 2, map.tileHeight - 2);
  }, [map, bundle, images, selectedObjectId, hover, strokePreview, rectPreview, tool, grid, zoom, lockedLayerIds, activeLayerId, selectedTile, cursor, blockedKeys, isStartMap, spawn, pixelWidth, pixelHeight, theme]);

  function cellFromPoint(clientX: number, clientY: number, bounds: DOMRect): CanvasCell | null {
    if (bounds.width === 0 || bounds.height === 0) return null;
    const x = Math.floor((clientX - bounds.left) / bounds.width * map.width);
    const y = Math.floor((clientY - bounds.top) / bounds.height * map.height);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
    return { x, y };
  }

  function cellFromPointer(event: ReactPointerEvent<HTMLCanvasElement>): CanvasCell | null {
    return cellFromPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
  }

  function handleDrop(event: DragEvent<HTMLCanvasElement>) {
    event.preventDefault();
    const assetId = event.dataTransfer.getData("application/x-codequest-asset") || event.dataTransfer.getData("text/plain");
    const cell = cellFromPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    if (assetId && cell) onAssetDrop(assetId, cell);
  }

  function locked(): boolean {
    return lockedLayerIds.includes(activeLayerId);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.button !== 2) return;
    const cell = cellFromPointer(event);
    if (!cell) return;
    event.preventDefault();
    event.currentTarget.focus();
    setHover(cell);
    onCursor(cell);
    const erase = tool === "eraser" || event.button === 2 || (tool === "collision" && event.shiftKey);
    if (tool === "select") { onSelect(cell); return; }
    if (tool === "event") { onPlace(cell); return; }
    if (tool === "fill") { if (!locked()) onFill(cell, erase); return; }
    if (locked()) { onStatus("图层已锁定"); return; }
    if (tool === "rectangle" || tool === "zone") {
      rectRef.current = { start: cell, end: cell };
      setRectPreview(rectRef.current);
    } else {
      const strokeId = `stroke-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      strokeRef.current = { cells: [cell], erase, last: cell, id: strokeId };
      setStrokePreview([cell]);
      onStroke([cell], erase, strokeId);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const cell = cellFromPointer(event);
    setHover(cell);
    if (!cell) return;
    if (rectRef.current) {
      rectRef.current = { ...rectRef.current, end: cell };
      setRectPreview(rectRef.current);
    } else if (strokeRef.current) {
      const drawn = lineCells(strokeRef.current.last, cell);
      strokeRef.current = {
        ...strokeRef.current,
        last: cell,
        cells: [...strokeRef.current.cells, ...drawn.filter((item) => !strokeRef.current!.cells.some((existing) => keyOf(existing) === keyOf(item)))],
      };
      setStrokePreview(strokeRef.current.cells);
    }
  }

  function finishPointer(event: ReactPointerEvent<HTMLCanvasElement>) {
    const cell = cellFromPointer(event) ?? rectRef.current?.end ?? null;
    if (rectRef.current && cell) {
      if (tool === "zone") onZone(rectRef.current.start, cell);
      else onRectangle(rectRef.current.start, cell, tool === "eraser" || event.shiftKey);
    } else if (strokeRef.current) {
      onStroke(strokeRef.current.cells, strokeRef.current.erase, strokeRef.current.id);
    }
    rectRef.current = null;
    strokeRef.current = null;
    setRectPreview(null);
    setStrokePreview([]);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function cancelPointer() {
    rectRef.current = null;
    strokeRef.current = null;
    setRectPreview(null);
    setStrokePreview([]);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    const moves: Record<string, CanvasCell> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    };
    if (moves[event.key]) {
      event.preventDefault();
      const delta = moves[event.key];
      onCursor({ x: Math.max(0, Math.min(map.width - 1, cursor.x + delta.x)), y: Math.max(0, Math.min(map.height - 1, cursor.y + delta.y)) });
      onStatus(`(${Math.max(0, Math.min(map.width - 1, cursor.x + delta.x))}, ${Math.max(0, Math.min(map.height - 1, cursor.y + delta.y))})`);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (tool === "select") onSelect(cursor);
      else if (tool === "event") onPlace(cursor);
      else if (tool === "fill") onFill(cursor, false);
      else if (tool === "rectangle" || tool === "zone") onRectangle(cursor, cursor, false);
      else onStroke([cursor], tool === "eraser" || tool === "collision", `key-${Date.now()}`);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onDelete(cursor); }
    if (event.key === "Escape") cancelPointer();
  }

  return (
    <div className="canvas-scroll">
      <canvas
        ref={canvasRef}
        className="map-canvas"
        width={pixelWidth}
        height={pixelHeight}
        style={{ width: pixelWidth * zoom / 100, height: pixelHeight * zoom / 100 }}
        role="application"
        tabIndex={0}
        aria-label={t("editor.canvas.label", { width: map.width, height: map.height })}
        aria-describedby="canvas-help"
        data-testid="map-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={cancelPointer}
        onPointerLeave={() => { if (!strokeRef.current && !rectRef.current) setHover(null); }}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
        onDrop={handleDrop}
        onKeyDown={handleKeyDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {t("editor.canvas.hint")}
      </canvas>
    </div>
  );
}

export function findObjectAt(map: EditorMap, cell: CanvasCell) {
  return objectAt(map, cell.x, cell.y);
}
