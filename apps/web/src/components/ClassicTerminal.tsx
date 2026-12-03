import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { RotateCcw } from "lucide-react";
import { openContainerSession, type ContainerSession } from "@codequest/runtime-shell/src/container-runtime";
import { ContainerStartupProgress, type ContainerStartupProgressState } from "./ContainerStartupProgress";
import { useI18n } from "../i18n/I18nProvider";
import { useTheme } from "../theme/ThemeProvider";
import { terminalTheme } from "../terminal-theme";
import { TerminalFrame } from "./TerminalFrame";
import "@xterm/xterm/css/xterm.css";

const DOWNLOAD_STALL_MS = 120_000;
const BOOT_TIMEOUT_MS = 30_000;

interface Props {
  /** Files written into the container before the shell starts. */
  presetFiles: Record<string, string>;
  /** Stable id used by c2w startup progress broadcasts and runtime URLs. */
  requestId: string;
  title: string;
  /** Start the Container Net Inspector in the same session. */
  inspector?: boolean;
  /** Exposes the live session to the classic judge area. */
  onSession?: (session: ContainerSession | null) => void;
  /** Fires when the async inspector client is reachable (or fails). */
  onInspectorReady?: (ready: boolean, error?: string) => void;
}

/**
 * Classic c2w mode: xterm bytes go straight to a real container2wasm shell.
 * The learner never edits a script in Monaco in this mode.
 */
export function ClassicTerminal({ presetFiles, requestId, title, inspector = false, onSession, onInspectorReady }: Props) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const tRef = useRef(t);
  tRef.current = t;
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  const onInspectorReadyRef = useRef(onInspectorReady);
  onInspectorReadyRef.current = onInspectorReady;
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const inputDisposablesRef = useRef<Array<{ dispose(): void }>>([]);
  const progressChannelRef = useRef<BroadcastChannel | null>(null);
  const sessionGeneration = useRef(0);
  const [progress, setProgress] = useState<ContainerStartupProgressState | null>(null);
  const encoder = new TextEncoder();

  const start = async () => {
    const term = termRef.current;
    if (!term) return;
    const generation = ++sessionGeneration.current;
    onSessionRef.current?.(null);
    onInspectorReadyRef.current?.(false);
    stopRef.current?.();
    inputDisposablesRef.current = [];
    progressChannelRef.current?.close();
    progressChannelRef.current = null;

    let stopped = false;
    let stdoutStarted = false;
    let startupTimer: ReturnType<typeof setTimeout> | null = null;
    const clearStartupTimer = () => {
      if (startupTimer) clearTimeout(startupTimer);
      startupTimer = null;
    };
    const scheduleStartupTimeout = (delay: number, reason: "download" | "boot") => {
      clearStartupTimer();
      if (stopped || stdoutStarted) return;
      startupTimer = setTimeout(() => {
        if (stopped || stdoutStarted || generation !== sessionGeneration.current) return;
        stopRef.current?.();
        const message = reason === "download" ? "terminal.downloadTimeout" : "terminal.timeout";
        const title = reason === "download" ? "terminal.downloadTimedOut" : "terminal.timedOut";
        setProgress({ phase: "error", message: tRef.current(message) });
        term.writeln(`\r\n\x1b[31m${tRef.current(title)}\x1b[0m`);
      }, delay);
    };

    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("codequest-c2w-progress");
      channel.onmessage = (event: MessageEvent<ContainerStartupProgressState>) => {
        const next = event.data;
        if (!next || !["downloading", "starting", "error"].includes(next.phase)) return;
        if (generation !== sessionGeneration.current) return;
        if (next.requestId && next.requestId !== requestId) return;
        setProgress({
          ...next,
          loaded: Number.isFinite(next.loaded) ? next.loaded : 0,
          total: Number.isFinite(next.total) ? next.total : 0,
          message: next.message?.slice(0, 200),
        });
        if (next.phase === "downloading") scheduleStartupTimeout(DOWNLOAD_STALL_MS, "download");
        else if (next.phase === "starting") scheduleStartupTimeout(BOOT_TIMEOUT_MS, "boot");
        else clearStartupTimer();
      };
      progressChannelRef.current = channel;
    }
    setProgress({ phase: "downloading", loaded: 0, total: 0 });
    scheduleStartupTimeout(DOWNLOAD_STALL_MS, "download");
    term.clear();

    // WASI c2w only accepts a TTY size at startup, so measure once after fonts settle.
    if (document.fonts) await document.fonts.ready.catch(() => undefined);
    try { fitRef.current?.fit(); } catch { /* the terminal may be unmounting */ }
    const terminalSize = { cols: term.cols, rows: term.rows };
    if (host.current) {
      host.current.dataset.terminalCols = String(terminalSize.cols);
      host.current.dataset.terminalRows = String(terminalSize.rows);
    }

    let session;
    try {
      session = await openContainerSession(presetFiles, {
        requestId,
        terminalSize,
        inspector,
        onExit: (code) => {
          if (generation !== sessionGeneration.current || stopped) return;
          stopped = true;
          clearStartupTimer();
          for (const disposable of inputDisposablesRef.current) disposable.dispose();
          inputDisposablesRef.current = [];
          setProgress(null);
          term.writeln(`\r\n\x1b[33m${tRef.current("terminal.exited", { code })}\x1b[0m`);
        },
      });
      if (stopped || generation !== sessionGeneration.current) { session.close(); return; }
      onSessionRef.current?.(session);
      if (inspector) {
        void session.inspectorReady
          ?.then(() => { if (generation === sessionGeneration.current) onInspectorReadyRef.current?.(true); })
          .catch((error) => {
            if (generation === sessionGeneration.current) {
              onInspectorReadyRef.current?.(false, error instanceof Error ? error.message : String(error));
            }
          });
      } else {
        onInspectorReadyRef.current?.(true);
      }
    } catch (error) {
      if (generation !== sessionGeneration.current) return;
      clearStartupTimer();
      const message = error instanceof Error ? error.message : String(error);
      setProgress({ phase: "error", message });
      term.writeln(`\r\n\x1b[31m${tRef.current("terminal.startFailed", { message })}\x1b[0m`);
      term.writeln(`\x1b[90m${tRef.current("terminal.uploadHint")}\x1b[0m`);
      return;
    }

    const stdin = session.stdio.stdin.getWriter();
    const stdout = session.stdio.stdout.getReader();
    const stderr = session.stdio.stderr.getReader();
    stopRef.current = () => {
      stopped = true;
      clearStartupTimer();
      for (const disposable of inputDisposablesRef.current) disposable.dispose();
      inputDisposablesRef.current = [];
      session.close(stdin, { stdout, stderr });
    };

    const pump = async (reader: ReadableStreamDefaultReader<Uint8Array>, name: "stdout" | "stderr") => {
      const streamDecoder = new TextDecoder();
      while (!stopped) {
        const { done, value } = await reader.read();
        if (done || stopped) break;
        if (name === "stdout") {
          stdoutStarted = true;
          clearStartupTimer();
          setProgress(null);
        }
        term.write(streamDecoder.decode(value, { stream: true }));
      }
    };
    void pump(stdout, "stdout");
    void pump(stderr, "stderr");

    // A real terminal: forwarding every key byte keeps Tab, arrows, Ctrl-C and vi working.
    inputDisposablesRef.current = [
      term.onData((data) => { void stdin.write(encoder.encode(data)).catch(() => undefined); }),
      term.onBinary((data) => {
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        void stdin.write(bytes).catch(() => undefined);
      }),
    ];
    term.focus();
  };

  useEffect(() => {
    const terminal = new Terminal({
      cursorBlink: true, fontSize: 13, convertEol: false, scrollback: 4000,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      theme: terminalTheme(theme),
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    termRef.current = terminal;
    fitRef.current = fitAddon;
    if (host.current) {
      terminal.open(host.current);
      fitAddon.fit();
    }
    void start();
    return () => {
      sessionGeneration.current++;
      onSessionRef.current?.(null);
      onInspectorReadyRef.current?.(false);
      stopRef.current?.();
      progressChannelRef.current?.close();
      progressChannelRef.current = null;
      termRef.current = null;
      fitRef.current = null;
      terminal.dispose();
    };
  }, []);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = terminalTheme(theme);
  }, [theme]);

  return (
    <div className="classic-terminal" data-testid="classic-terminal">
      <div className="classic-terminal-toolbar">
        <span className="tag lang">c2w</span>
        <button type="button" className="button button-ghost button-small" data-testid="classic-terminal-restart"
          onClick={() => void start()}>
          <RotateCcw size={14} aria-hidden="true" />{t("terminal.restart")}
        </button>
      </div>
      <TerminalFrame hostRef={host} title={title} />
      {progress && <ContainerStartupProgress progress={progress} />}
    </div>
  );
}
