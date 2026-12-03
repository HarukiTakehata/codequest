import { useEffect, useRef, useState } from "react";
import {
  RPGJS_PREVIEW_DOCUMENT, RPGJS_PREVIEW_READY, isRpgjsPreviewMessage, type RpgjsPreviewDocumentMessage,
} from "../../../../src/lib/rpgjs/preview-protocol";
import { useI18n } from "../i18n/I18nProvider";
import { RpgjsCourseView } from "../rpgjs-player/course-view";
import { fromEditorBundle } from "../rpgjs-player/editor-bundle";
import type { RpgjsPlayerCourse } from "../rpgjs-player/types";

const PREVIEW_READY_INTERVAL = 400;

function allowedParentOrigins(): Set<string> {
  const origins = new Set([window.location.origin]);
  if (import.meta.env.DEV) {
    origins.add("http://localhost:5175");
    origins.add("http://127.0.0.1:5175");
  }
  return origins;
}

function isEditorBundle(value: unknown): value is Parameters<typeof fromEditorBundle>[0] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const bundle = value as Record<string, unknown>;
  const project = bundle.project;
  if (!project || typeof project !== "object" || Array.isArray(project)) return false;
  const projectRecord = project as Record<string, unknown>;
  return typeof projectRecord.id === "string"
    && typeof projectRecord.title === "string"
    && Boolean(projectRecord.start)
    && Boolean(bundle.maps) && typeof bundle.maps === "object"
    && Boolean(bundle.tilesets) && typeof bundle.tilesets === "object"
    && Boolean(bundle.files) && typeof bundle.files === "object";
}

/**
 * Learner-side host for the editor's RPGJS iframe. It renders the exact same
 * RpgjsCourseView as `/courses/:id`; only the draft source differs.
 */
export function RpgjsPreviewHost() {
  const { t } = useI18n();
  const [model, setModel] = useState<RpgjsPlayerCourse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const embedded = useRef(typeof window !== "undefined" && window.parent !== window);

  useEffect(() => {
    if (!embedded.current) return;
    const origins = allowedParentOrigins();
    const awaitingDocument = !model && !error;
    const sendReady = () => window.parent.postMessage({ type: RPGJS_PREVIEW_READY, v: 1 }, "*");
    if (awaitingDocument) sendReady();
    const readyTimer = window.setInterval(() => {
      if (awaitingDocument) sendReady();
    }, PREVIEW_READY_INTERVAL);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || !origins.has(event.origin)) return;
      if (!isRpgjsPreviewMessage(event.data) || event.data.type !== RPGJS_PREVIEW_DOCUMENT) return;
      const message: RpgjsPreviewDocumentMessage = event.data;
      if (!isEditorBundle(message.bundle)) {
        setError(t("rpgjs.previewInvalid"));
        return;
      }
      try {
        setModel(fromEditorBundle(message.bundle, message.media));
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearInterval(readyTimer);
      window.removeEventListener("message", onMessage);
    };
  }, [error, model, t]);

  if (!embedded.current) {
    return (
      <main className="rpgjs-preview-embed rpgjs-preview-embed-message" role="status" data-testid="rpgjs-preview-embed-message">
        <p>{t("rpgjs.previewNotEmbedded")}</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="rpgjs-preview-embed rpgjs-preview-embed-message" role="alert" data-testid="rpgjs-preview-embed-error">
        <h1>{t("rpgjs.previewInvalid")}</h1>
        <p>{error}</p>
      </main>
    );
  }

  if (!model) {
    return (
      <main className="rpgjs-preview-embed rpgjs-preview-embed-message" role="status" data-testid="rpgjs-preview-embed-waiting">
        <span className="loading-orbit" aria-hidden="true" />
        <p>{t("rpgjs.previewLoading")}</p>
      </main>
    );
  }

  return (
    <div className="rpgjs-preview-embed" data-testid="rpgjs-preview-embed">
      <RpgjsCourseView
        course={{
          id: model.project.id,
          title: model.project.title,
          summary: model.project.summary,
        }}
        model={model}
        preview
        onBack={() => undefined}
      />
    </div>
  );
}
