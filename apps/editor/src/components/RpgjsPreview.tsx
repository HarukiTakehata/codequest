/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MonitorPlay, RefreshCw } from "lucide-react";
import {
  RPGJS_PREVIEW_DOCUMENT, RPGJS_PREVIEW_READY, isRpgjsPreviewMessage,
} from "../../../../src/lib/rpgjs/preview-protocol";
import { useEditorI18n } from "../i18n/editorStrings";
import type { EditorBundle } from "../model/types";

interface Props {
  bundle: EditorBundle;
  images: Record<string, HTMLImageElement | undefined>;
}

const LEARNER_DEV_PORT = "5173";
const imageDataUrls = new WeakMap<HTMLImageElement, string>();

/** Only the bytes already loaded in the editor cross the iframe boundary. */
function imageDataUrl(image: HTMLImageElement | undefined): string | undefined {
  if (!image?.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return undefined;
  const cached = imageDataUrls.get(image);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  try {
    context.drawImage(image, 0, 0);
    const url = canvas.toDataURL("image/png");
    imageDataUrls.set(image, url);
    return url;
  } catch {
    return undefined;
  }
}

function learnerPreviewUrl(): string {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const url = new URL(window.location.href);
    url.port = LEARNER_DEV_PORT;
    url.pathname = "/preview/rpgjs";
    url.search = "";
    url.hash = "";
    return url.toString();
  }
  return "/preview/rpgjs";
}

/**
 * The editor hosts the real learner RPGJS view in an iframe. Draft map, events
 * and media are posted as data; the iframe never renders a second player UI.
 */
export function RpgjsPreview({ bundle, images }: Props) {
  const { tx } = useEditorI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const target = useMemo(learnerPreviewUrl, []);
  const targetOrigin = useMemo(
    () => typeof window === "undefined" ? "*" : new URL(target, window.location.href).origin,
    [target],
  );
  const media = useMemo(() => {
    const result: Record<string, string> = {};
    for (const [id, image] of Object.entries(images)) {
      const url = imageDataUrl(image);
      if (url) result[id] = url;
    }
    return result;
  }, [images]);

  const sendDocument = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage({
      type: RPGJS_PREVIEW_DOCUMENT,
      v: 1,
      bundle,
      media,
    }, targetOrigin);
  }, [bundle, media, targetOrigin]);

  useEffect(() => {
    const timer = window.setTimeout(sendDocument, 120);
    return () => window.clearTimeout(timer);
  }, [sendDocument, reloadKey]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame?.contentWindow || event.source !== frame.contentWindow) return;
      if (event.origin !== targetOrigin || !isRpgjsPreviewMessage(event.data)) return;
      if (event.data.type === RPGJS_PREVIEW_READY) {
        setStatus("ready");
        sendDocument();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sendDocument, targetOrigin]);

  useEffect(() => { setStatus("loading"); }, [reloadKey]);

  return (
    <div className="rpgjs-player-preview" data-testid="rpgjs-student-preview" data-status={status}>
      <div className="rpgjs-player-preview-toolbar">
        <span className="rpgjs-player-preview-badge">
          <MonitorPlay size={14} aria-hidden="true" />{tx("cx.rpgjs.previewStudentView")}
        </span>
        <button type="button" className="button button-ghost button-small" data-testid="rpgjs-preview-reload"
          onClick={() => setReloadKey((key) => key + 1)}>
          <RefreshCw size={14} aria-hidden="true" />{tx("cx.rpgjs.previewReload")}
        </button>
      </div>
      <div className="rpgjs-player-preview-frame">
        <iframe
          key={reloadKey}
          ref={iframeRef}
          className="rpgjs-player-preview-iframe"
          src={target}
          title={tx("cx.rpgjs.previewStudentView")}
          data-testid="rpgjs-preview-frame"
        />
        {status === "loading" && (
          <div className="rpgjs-player-preview-status" role="status" data-testid="rpgjs-preview-loading">
            <span className="loading-orbit" aria-hidden="true" />
            <span>{tx("cx.rpgjs.previewLoading")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
