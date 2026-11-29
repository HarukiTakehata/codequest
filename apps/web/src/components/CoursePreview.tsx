import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Map as MapIcon, RefreshCw } from "lucide-react";
import { ApiError, api, type CourseInfo } from "../api";
import { CoursePreviewError, parseCoursePreview, type CoursePreview as PreviewModel, type PreviewTileset } from "../course-preview";
import { useI18n } from "../i18n";
import { localizeError } from "../i18n/errors";
import { LEARNER_PATHS } from "../router";

interface LoadedPreview {
  model: PreviewModel;
  images: Map<string, HTMLImageElement>;
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; preview: LoadedPreview };

async function loadImages(model: PreviewModel): Promise<Map<string, HTMLImageElement>> {
  const images = new Map<string, HTMLImageElement>();
  for (const tileset of model.map.tilesets) {
    if (!tileset.image || images.has(tileset.file)) continue;
    const image = new Image();
    image.decoding = "async";
    image.src = tileset.image;
    try {
      await image.decode();
    } catch {
      throw new CoursePreviewError("MEDIA_INVALID", `Image could not be decoded: ${tileset.file}`, tileset.file);
    }
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      throw new CoursePreviewError("MEDIA_INVALID", `Image has no usable dimensions: ${tileset.file}`, tileset.file);
    }
    images.set(tileset.file, image);
  }
  return images;
}

function tilesetForGid(tilesets: PreviewTileset[], gid: number): PreviewTileset | undefined {
  return tilesets.find((tileset) => gid >= tileset.firstGid && gid < tileset.firstGid + tileset.tileCount);
}

function drawPreview(canvas: HTMLCanvasElement, model: PreviewModel, images: Map<string, HTMLImageElement>): void {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#dbeafe";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = false;

  for (const layer of model.map.layers) {
    if (!layer.visible || layer.collision) continue;
    for (let index = 0; index < layer.cells.length; index += 1) {
      const gid = layer.cells[index]! & 0x0fffffff;
      if (gid === 0) continue;
      const tileset = tilesetForGid(model.map.tilesets, gid);
      const image = tileset ? images.get(tileset.file) : undefined;
      if (!tileset || !image) throw new CoursePreviewError("TILESET_IMAGE_MISSING", "A rendered tile has no image", tileset?.file);
      const localId = gid - tileset.firstGid;
      const sourceX = tileset.margin + (localId % tileset.columns) * (tileset.tileWidth + tileset.spacing);
      const sourceY = tileset.margin + Math.floor(localId / tileset.columns) * (tileset.tileHeight + tileset.spacing);
      if (sourceX + tileset.tileWidth > image.naturalWidth || sourceY + tileset.tileHeight > image.naturalHeight) {
        throw new CoursePreviewError("MEDIA_INVALID", "The tilesheet is smaller than its declared tiles", tileset.file);
      }
      const x = (index % model.map.width) * model.map.tileWidth;
      const y = Math.floor(index / model.map.width) * model.map.tileHeight;
      context.drawImage(image, sourceX, sourceY, tileset.tileWidth, tileset.tileHeight, x, y, model.map.tileWidth, model.map.tileHeight);
    }
  }

  context.fillStyle = "rgb(220 38 38 / 22%)";
  for (const layer of model.map.layers) {
    if (!layer.visible || !layer.collision) continue;
    for (let index = 0; index < layer.cells.length; index += 1) {
      if (layer.cells[index] === 0) continue;
      context.fillRect((index % model.map.width) * model.map.tileWidth, Math.floor(index / model.map.width) * model.map.tileHeight, model.map.tileWidth, model.map.tileHeight);
    }
  }

  const centerX = (model.spawn.x + 0.5) * model.map.tileWidth;
  const centerY = (model.spawn.y + 0.5) * model.map.tileHeight;
  const radius = Math.max(5, Math.min(model.map.tileWidth, model.map.tileHeight) * 0.32);
  context.beginPath();
  context.arc(centerX, centerY, radius + 3, 0, Math.PI * 2);
  context.fillStyle = "rgb(255 255 255 / 92%)";
  context.fill();
  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.fillStyle = "#2563eb";
  context.fill();
  const direction = model.spawn.direction;
  const offset = radius * 0.52;
  const dx = direction === "left" ? -offset : direction === "right" ? offset : 0;
  const dy = direction === "up" ? -offset : direction === "down" ? offset : 0;
  context.beginPath();
  context.moveTo(centerX, centerY);
  context.lineTo(centerX + dx, centerY + dy);
  context.strokeStyle = "white";
  context.lineWidth = 2;
  context.stroke();
}

function PreviewError({ title, description, onBack, onRetry }: {
  title: string;
  description: string;
  onBack: () => void;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <section className="empty-state course-preview-error" role="alert" aria-labelledby="course-preview-error-title">
        <span className="state-icon"><MapIcon size={28} aria-hidden="true" /></span>
        <h1 id="course-preview-error-title">{title}</h1>
        <p>{description}</p>
        <div className="preview-error-actions">
          {onRetry && <button type="button" className="button button-outline" onClick={onRetry}><RefreshCw size={16} />{t("common.retry")}</button>}
          <a className="button button-primary" href={LEARNER_PATHS.courses} onClick={(event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onBack();
            }
          }}><ArrowLeft size={16} />{t("stage.back")}</a>
        </div>
      </section>
    </div>
  );
}

export function CoursePreview({ course, onBack }: { course: CourseInfo; onBack: () => void }) {
  const { t } = useI18n();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [renderError, setRenderError] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    setRenderError(false);
    void (async () => {
      try {
        const result = await api.pack(course.id);
        const model = parseCoursePreview(result.pack);
        const images = await loadImages(model);
        if (!cancelled) setState({ status: "ready", preview: { model, images } });
      } catch (error) {
        if (!cancelled) setState({ status: "error", error });
      }
    })();
    return () => { cancelled = true; };
  }, [course.id, revision]);

  useEffect(() => {
    if (state.status !== "ready" || !canvasRef.current) return;
    try {
      drawPreview(canvasRef.current, state.preview.model, state.preview.images);
      setRenderError(false);
    } catch {
      setRenderError(true);
    }
  }, [state]);

  if (state.status === "loading") {
    return <div className="loading-screen" role="status"><span className="loading-orbit" /><p>{t("coursePreview.loading")}</p></div>;
  }

  if (state.status === "error") {
    const error = state.error;
    const legacy = (error instanceof CoursePreviewError && error.code === "LEGACY_FORMAT_REMOVED") ||
      (error instanceof ApiError && error.code === "LEGACY_FORMAT_REMOVED");
    if (legacy) {
      return <PreviewError title={t("coursePreview.legacyTitle")} description={t("coursePreview.legacyDescription")} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError && (error.code === "MEDIA_MISSING" || error.code === "TILESET_IMAGE_MISSING")) {
      return <PreviewError title={t("coursePreview.missingMediaTitle")} description={t("coursePreview.missingMediaDescription", { path: error.path ?? "?" })} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError && error.code === "MEDIA_EXTERNAL_FORBIDDEN") {
      return <PreviewError title={t("coursePreview.invalidTitle")} description={t("coursePreview.externalMediaDescription", { path: error.path ?? "?" })} onBack={onBack} />;
    }
    if (error instanceof CoursePreviewError) {
      return <PreviewError title={t("coursePreview.invalidTitle")} description={t("coursePreview.invalidDescription")} onBack={onBack} />;
    }
    return <PreviewError title={t("coursePreview.loadTitle")} description={localizeError(error, t, "coursePreview.loadTitle")} onBack={onBack} onRetry={() => setRevision((value) => value + 1)} />;
  }

  if (renderError) {
    return <PreviewError title={t("coursePreview.canvasTitle")} description={t("coursePreview.canvasDescription")} onBack={onBack} onRetry={() => setRevision((value) => value + 1)} />;
  }

  const { model } = state.preview;
  const mapLabel = t("editor.canvas.label", { width: model.map.width, height: model.map.height });
  return (
    <div className="page-container course-preview-page">
      <header className="page-hero course-preview-header">
        <div>
          <a className="back-link" href={LEARNER_PATHS.courses} onClick={(event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onBack();
            }
          }}><ArrowLeft size={16} />{t("stage.back")}</a>
          <span className="eyebrow">{t("coursePreview.readOnly")}</span>
          <h1>{course.title}</h1>
          <p>{course.summary}</p>
        </div>
      </header>

      <section className="panel course-preview-panel" aria-labelledby="course-map-title">
        <div className="course-preview-toolbar">
          <div><span className="section-kicker">{t("coursePreview.entryMap")}</span><h2 id="course-map-title">{model.map.name}</h2></div>
          <span className="preview-spawn-key"><i aria-hidden="true" />{t("coursePreview.spawn")} ({model.spawn.x}, {model.spawn.y})</span>
        </div>
        <div className="course-canvas-scroll">
          <canvas ref={canvasRef} width={model.map.pixelWidth} height={model.map.pixelHeight} role="img" aria-label={mapLabel} />
        </div>
        <div className="course-preview-footer"><span>{model.map.width} × {model.map.height}</span><span>{model.map.tileWidth} × {model.map.tileHeight} px</span><span>{model.project.id} · v{course.version}</span></div>
      </section>
    </div>
  );
}
