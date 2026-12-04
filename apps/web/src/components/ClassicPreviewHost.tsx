import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CLASSIC_PREVIEW_DOCUMENT, CLASSIC_PREVIEW_NAVIGATE, CLASSIC_PREVIEW_READY,
  isClassicPreviewMessage, type ClassicPreviewDocumentMessage,
} from "../../../../src/lib/classic/preview-protocol";
import { parseClassicPreviewPack, type ClassicPreviewData } from "../classic-preview-data";
import { useI18n } from "../i18n/I18nProvider";
import { ClassicCoursePage, type ClassicPreviewSession } from "./ClassicCoursePage";

const PREVIEW_READY_INTERVAL = 400;

function allowedParentOrigins(): Set<string> {
  const origins = new Set([window.location.origin]);
  if (import.meta.env.DEV) {
    origins.add("http://localhost:5175");
    origins.add("http://127.0.0.1:5175");
  }
  return origins;
}

export function ClassicPreviewHost() {
  const { t } = useI18n();
  const [data, setData] = useState<ClassicPreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [levelId, setLevelId] = useState<string | undefined>();
  const [version, setVersion] = useState(0);
  const [dialogueOverride, setDialogueOverride] = useState<{ id: string; run: number; nodeId?: string } | null>(null);
  const parentOrigin = useRef<string>("");
  const embedded = useRef(typeof window !== "undefined" && window.parent !== window);

  useEffect(() => {
    if (!embedded.current) return;
    const origins = allowedParentOrigins();
    const awaitingDocument = !data && !error && !empty;
    const sendReady = () => window.parent.postMessage({ type: CLASSIC_PREVIEW_READY, v: 1 }, "*");
    if (awaitingDocument) sendReady();
    const readyTimer = window.setInterval(() => {
      if (awaitingDocument) sendReady();
    }, PREVIEW_READY_INTERVAL);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || !origins.has(event.origin)) return;
      if (!isClassicPreviewMessage(event.data) || event.data.type !== CLASSIC_PREVIEW_DOCUMENT) return;
      const message: ClassicPreviewDocumentMessage = event.data;
      parentOrigin.current = event.origin;
      const parsed = parseClassicPreviewPack(message.files);
      if (parsed.empty) {
        setEmpty(true);
        setError(null);
        setData(null);
        return;
      }
      if (!parsed.data) {
        setEmpty(false);
        setError(parsed.error ?? t("classic.loadFailed"));
        setData(null);
        return;
      }
      setEmpty(false);
      setData(parsed.data);
      setError(null);
      setVersion((value) => value + 1);
      setLevelId((current) => {
        const requested = message.levelId;
        if (requested && parsed.data!.outline.levels.some((level) => level.id === requested)) return requested;
        if (current && parsed.data!.outline.levels.some((level) => level.id === current)) return current;
        return parsed.data!.outline.progress.currentLevelId ?? parsed.data!.outline.levels[0]?.id;
      });
      const requestedDialogue = message.dialogueId && parsed.data.dialogues[message.dialogueId]
        ? { id: message.dialogueId, run: message.dialogueRun ?? 0, nodeId: message.nodeId }
        : null;
      setDialogueOverride(requestedDialogue);
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearInterval(readyTimer);
      window.removeEventListener("message", onMessage);
    };
  }, [data, empty, error, t]);

  const navigate = useCallback((nextLevelId: string) => {
    setLevelId(nextLevelId);
    window.parent.postMessage(
      { type: CLASSIC_PREVIEW_NAVIGATE, v: 1, levelId: nextLevelId },
      parentOrigin.current || "*",
    );
  }, []);

  const preview = useMemo<ClassicPreviewSession | undefined>(() => {
    if (!data) return undefined;
    const dialogue = dialogueOverride ? data.dialogues[dialogueOverride.id] : undefined;
    // Event-flow "run from this node" only changes the preview start pointer;
    // an unknown or removed node falls back to the dialogue's own start node.
    const startNodeId = dialogueOverride?.nodeId && dialogue?.nodes.some((node) => node.id === dialogueOverride.nodeId)
      ? dialogueOverride.nodeId
      : undefined;
    const previewDialogue = dialogue && startNodeId ? { ...dialogue, startNodeId } : dialogue;
    return {
      version,
      outline: data.outline,
      levels: data.levels,
      mediaUrls: data.mediaUrls,
      dialogueOverride: previewDialogue && dialogueOverride
        ? { dialogue: previewDialogue, run: dialogueOverride.run }
        : null,
    };
  }, [data, dialogueOverride, version]);

  if (!embedded.current) {
    return (
      <main className="classic-preview-embed classic-preview-embed-message" role="status" data-testid="classic-preview-embed-message">
        <p>{t("classic.previewNotEmbedded")}</p>
      </main>
    );
  }

  if (empty) {
    return (
      <main className="classic-preview-embed classic-preview-embed-message" role="status" data-testid="classic-preview-embed-empty">
        <h1>{t("classic.projectEmpty")}</h1>
        <p>{t("classic.projectEmptyHint")}</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="classic-preview-embed classic-preview-embed-message" role="alert" data-testid="classic-preview-embed-error">
        <h1>{t("classic.loadFailed")}</h1>
        <p>{error}</p>
      </main>
    );
  }

  if (!data || !preview) {
    return (
      <main className="classic-preview-embed classic-preview-embed-message" role="status" data-testid="classic-preview-embed-waiting">
        <span className="loading-orbit" aria-hidden="true" />
        <p>{t("classic.loading")}</p>
      </main>
    );
  }

  return (
    <div className="classic-preview-embed" data-testid="classic-preview-embed">
      <ClassicCoursePage
        course={data.course}
        levelId={levelId}
        onBack={() => undefined}
        onLevelChange={(next) => { if (next) navigate(next); }}
        preview={preview}
      />
    </div>
  );
}
