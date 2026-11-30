/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MonitorPlay, RefreshCw } from "lucide-react";
import {
  CLASSIC_PREVIEW_DOCUMENT, CLASSIC_PREVIEW_NAVIGATE, CLASSIC_PREVIEW_READY, isClassicPreviewMessage,
} from "../../../../../src/lib/classic/preview-protocol";
import { useEditorI18n } from "../../i18n/editorStrings";
import type { ClassicDocument } from "../../classic/model";
import { serializeClassic } from "../../classic/serialize";
import { ClassicTeacherContent } from "./ClassicTeacherContent";

interface Props {
  doc: ClassicDocument;
  levelId?: string | null;
  teacherContent: string;
  onTeacherContentChange: (value: string) => void;
  onSelectLevel?: (levelId: string) => void;
  previewDialogueId?: string | null;
  previewDialogueRun?: number;
}

const LEARNER_DEV_PORT = "5173";

/**
 * The editor never rebuilds the student UI: it hosts the real learner player in
 * an iframe and posts the local draft pack over `postMessage`. Production and
 * the Worker-served build are same-origin; only `vite dev` needs the learner
 * port because the two apps run on separate ports.
 */
function learnerPreviewUrl(): string {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const url = new URL(window.location.href);
    url.port = LEARNER_DEV_PORT;
    url.pathname = "/preview/classic";
    url.search = "";
    url.hash = "";
    return url.toString();
  }
  return "/preview/classic";
}

export function ClassicPreview({
  doc, levelId, teacherContent, onTeacherContentChange, onSelectLevel,
  previewDialogueId, previewDialogueRun,
}: Props) {
  const { tx } = useEditorI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const target = useMemo(learnerPreviewUrl, []);
  const targetOrigin = useMemo(
    () => typeof window === "undefined" ? "*" : new URL(target, window.location.href).origin,
    [target],
  );
  const files = useMemo(() => serializeClassic(doc), [doc]);

  const sendDocument = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage({
      type: CLASSIC_PREVIEW_DOCUMENT,
      v: 1,
      files,
      levelId: levelId ?? undefined,
      dialogueId: previewDialogueId ?? undefined,
      dialogueRun: previewDialogueRun ?? 0,
    }, targetOrigin);
  }, [files, levelId, previewDialogueId, previewDialogueRun, targetOrigin]);

  useEffect(() => {
    const timer = window.setTimeout(sendDocument, 120);
    return () => window.clearTimeout(timer);
  }, [sendDocument, reloadKey]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame?.contentWindow || event.source !== frame.contentWindow) return;
      if (event.origin !== targetOrigin || !isClassicPreviewMessage(event.data)) return;
      if (event.data.type === CLASSIC_PREVIEW_READY) {
        setStatus("ready");
        sendDocument();
        return;
      }
      if (event.data.type === CLASSIC_PREVIEW_NAVIGATE) onSelectLevel?.(event.data.levelId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelectLevel, sendDocument, targetOrigin]);

  useEffect(() => { setStatus("loading"); }, [reloadKey]);

  return (
    <div className="classic-player-preview" data-testid="classic-student-preview" data-status={status}>
      <div className="classic-player-preview-toolbar">
        <span className="classic-player-preview-badge">
          <MonitorPlay size={14} aria-hidden="true" />{tx("cx.classic.previewStudentView")}
        </span>
        <button type="button" className="button button-ghost button-small" data-testid="classic-preview-reload"
          onClick={() => setReloadKey((key) => key + 1)}>
          <RefreshCw size={14} aria-hidden="true" />{tx("cx.classic.previewReload")}
        </button>
      </div>
      <div className="classic-player-preview-frame">
        <iframe
          key={reloadKey}
          ref={iframeRef}
          className="classic-player-preview-iframe"
          src={target}
          title={tx("cx.classic.previewStudentView")}
          data-testid="classic-preview-frame"
        />
        {status === "loading" && (
          <div className="classic-player-preview-status" role="status" data-testid="classic-preview-loading">
            <span className="loading-orbit" aria-hidden="true" />
            <span>{tx("cx.classic.previewLoading")}</span>
          </div>
        )}
      </div>
      <details className="classic-player-preview-notes" data-testid="classic-preview-notes">
        <summary>{tx("cx.classic.teacherContent")}</summary>
        <ClassicTeacherContent value={teacherContent} onChange={onTeacherContentChange} />
      </details>
    </div>
  );
}
