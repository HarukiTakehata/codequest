import { applyPatches, commitHistory, emptyHistory, redo, undo, type HistoryState } from "../model/history";
import { createStarterBundle } from "../model/project";
import type { AssetKind, EditorBundle, EditorTool, Patch } from "../model/types";

export type SaveState = "unsaved" | "saving" | "saved" | "failed";
export interface LogEntry { id: string; text: string; kind: "info" | "error" | "success"; at: string }

export interface UiState {
  screen: "wizard" | "workspace";
  activeMapId: string;
  activeLayerId: string;
  tool: EditorTool;
  selectedTile: { tilesetId: string; tileKey: string } | null;
  selection: { kind: "none" | "event" | "layer" | "tile" | "map"; id: string };
  cursor: { x: number; y: number };
  zoom: number;
  grid: boolean;
  snap: boolean;
  leftTab: "scene" | "assets";
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  bottomCollapsed: boolean;
  lockedLayerIds: string[];
  checklistDismissed: boolean;
  helpOpen: boolean;
  issuesOpen: boolean;
  assetQuery: string;
  packFilter: string;
  kindFilter: AssetKind | "all";
  focusedIssue: string | null;
}

export interface WorkspaceState {
  document: EditorBundle;
  ui: UiState;
  history: HistoryState;
  dirty: boolean;
  saveState: SaveState;
  restored: boolean;
  fallback: boolean;
  log: LogEntry[];
}

export type WorkspaceAction =
  | { type: "load"; document: EditorBundle; ui?: Partial<UiState>; restored: boolean; fallback: boolean; dirty?: boolean }
  | { type: "command"; label: string; patches: Patch[]; mergeKey?: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "ui"; patch: Partial<UiState> }
  | { type: "saving" }
  | { type: "saved"; fallback: boolean }
  | { type: "saveFailed" }
  | { type: "log"; text: string; kind?: LogEntry["kind"] }
  | { type: "reset"; document: EditorBundle };

export function initialUi(document: EditorBundle): UiState {
  const activeMapId = document.project.start.mapId || Object.keys(document.maps)[0] || "map-001";
  return {
    screen: "workspace",
    activeMapId,
    activeLayerId: "ground",
    tool: "brush",
    selectedTile: { tilesetId: "placeholder", tileKey: "1" },
    selection: { kind: "map", id: activeMapId },
    cursor: { x: 0, y: 0 },
    zoom: 100,
    grid: true,
    snap: true,
    leftTab: "scene",
    leftCollapsed: false,
    rightCollapsed: false,
    bottomCollapsed: false,
    lockedLayerIds: [],
    checklistDismissed: false,
    helpOpen: false,
    issuesOpen: false,
    assetQuery: "",
    packFilter: "",
    kindFilter: "all",
    focusedIssue: null,
  };
}

export function createInitialState(): WorkspaceState {
  const document = createStarterBundle();
  return {
    document,
    ui: initialUi(document),
    history: emptyHistory(),
    dirty: false,
    saveState: "saved",
    restored: false,
    fallback: false,
    log: [],
  };
}

function addLog(log: LogEntry[], text: string, kind: LogEntry["kind"] = "info"): LogEntry[] {
  return [...log, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, kind, at: new Date().toISOString() }].slice(-40);
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "load":
      return {
        ...state,
        document: action.document,
        ui: { ...state.ui, ...action.ui },
        history: emptyHistory(),
        dirty: action.dirty ?? false,
        saveState: action.dirty ? "unsaved" : "saved",
        restored: action.restored,
        fallback: action.fallback,
        log: addLog(state.log, action.restored ? "草稿已恢复" : "新工程已就绪"),
      };
    case "command": {
      if (action.patches.length === 0) return state;
      const document = applyPatches(state.document, action.patches);
      return {
        ...state,
        document,
        history: commitHistory(state.history, action.label, action.patches, action.mergeKey),
        dirty: true,
        saveState: "unsaved",
        log: addLog(state.log, action.label, "info"),
      };
    }
    case "undo": {
      const result = undo(state.history, state.document);
      if (result.state === state.history) return state;
      return { ...state, history: result.state, document: result.root, dirty: true, saveState: "unsaved", log: addLog(state.log, "已撤销", "info") };
    }
    case "redo": {
      const result = redo(state.history, state.document);
      if (result.state === state.history) return state;
      return { ...state, history: result.state, document: result.root, dirty: true, saveState: "unsaved", log: addLog(state.log, "已重做", "info") };
    }
    case "ui":
      return { ...state, ui: { ...state.ui, ...action.patch } };
    case "saving":
      return { ...state, saveState: "saving" };
    case "saved":
      return { ...state, saveState: "saved", dirty: false, fallback: action.fallback };
    case "saveFailed":
      return { ...state, saveState: "failed" };
    case "log":
      return { ...state, log: addLog(state.log, action.text, action.kind ?? "info") };
    case "reset":
      return { ...state, document: action.document, ui: initialUi(action.document), history: emptyHistory(), dirty: true, saveState: "unsaved" };
    default:
      return state;
  }
}
