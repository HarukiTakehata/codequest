import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useI18n } from "@codequest/i18n";
import { describeEditorError, editorApi, type CourseSummary, type MediaLicenseInput, type MediaUploadResponse } from "./api";
import { AssetPanel } from "./components/AssetPanel";
import { CourseBrowser, type CourseSelectorKind, type LocalDraftSummary } from "./components/CourseBrowser";
import { HelpDialog } from "./components/HelpDialog";
import { TOOL_KEY_MAP } from "./components/toolMeta";
import { PublishDialog } from "./components/PublishDialog";
import { ResizeConfirmDialog } from "./components/ResizeConfirmDialog";
import { Inspector } from "./components/Inspector";
import { MapCanvas, type CanvasCell } from "./components/MapCanvas";
import { ModeToolbar } from "./components/ModeToolbar";
import { PreviewOverlay } from "./preview/PreviewOverlay";
import { ScenePanel } from "./components/ScenePanel";
import { SectionHelp } from "./components/SectionHelp";
import { ScriptPreview } from "./components/ScriptPreview";
import { StatusBar } from "./components/StatusBar";
import { useTheme } from "./theme/ThemeProvider";
import { TopBar, type EditorMode } from "./components/TopBar";
import { Wizard } from "./components/Wizard";
import { ClassicEditor } from "./components/classic/ClassicEditor";
import { ClassicPublishDialog } from "./components/classic/ClassicPublishDialog";
import {
  createStarterClassic, type ClassicDocument, type ClassicUi,
} from "./classic/model";
import { CLASSIC_MANIFEST_SCHEMA, classicDocumentFromFiles, parseClassicImport, serializeClassic } from "./classic/serialize";
import { validateClassicDocument } from "./classic/validate";
import { classicDraftIdFor, clearClassicDraft, listClassicDrafts, loadClassicDraft, loadClassicDraftById, saveClassicDraft } from "./storage/classic-draft";
import { useMediaImages } from "./hooks/useMediaImages";
import { useEditorI18n, type EditorKey } from "./i18n/editorStrings";
import { pathOf, removeKeyPatch, replacePatch } from "./model/history";
import { isNarrow, workspaceClass } from "./model/layout";
import {
  addLayer, addObject, collisionLayer, fillArea, isBlocked, moveLayer, objectAt, paintCells,
  rectangle, removeLayer, removeObject, resizeImpact, updateLayer, updateMapSize, updateObject,
  type ResizeImpact,
} from "./model/map-ops";
import { bundleFromCourseDetail } from "./model/course";
import { normalizeBundle } from "./model/normalize";
import { buildMediaCache, licenseProblemDetail, licenseRegistration, parseMediaIndex, type MediaCache } from "./model/media";
import {
  addMap as addMapToBundle, createStarterBundle, exportTiledJson, getEvents, makeEvent,
  migrateLegacyMap, parseTiledJson, projectFromWizard, removeMap, toLegacyMap, uniqueId,
  type CourseInfo, type CourseTemplate,
} from "./model/project";
import { mergeIssues, summarize, validateBundle } from "./model/validate";
import {
  AUTOSAVE_DELAY, type AssetKind, type EditorBundle, type EditorTileset, type EventFile,
  type EditorMap, type LicenseEntry, type MediaAsset, type MediaIndex, type MediaPack, type Patch,
  type ProjectJson, type TileRef, type ValidationIssue, type DraftRecord,
} from "./model/types";
import {
  isPaintableAsset, makeTilesetFromSlices, probeSheetGrid, sheetSlices, synthesizedSlices,
  tilesetIdForAsset, tilesetIdForSheet, type TileSlice,
} from "./model/tile-slices";
import { deleteDraft, listDraftSnapshots, loadDraft, loadDraftById, loadDraftSync, loadLegacyMap, mirrorLegacyMap, saveDraft } from "./storage/draft";
import { createInitialState, workspaceReducer, type SaveState, type UiState, type WorkspaceState } from "./state/workspace";

interface Notice {
  kind: "error" | "success" | "info";
  key: EditorKey | Parameters<ReturnType<typeof useI18n>["t"]>[0];
  params?: Record<string, string | number>;
}

export type LeftTab = "scene" | "assets";
/** Gap between the scroll container top and the anchored panel top. */
export const TAB_ANCHOR_GUTTER = 8;
/** Scroll sync only flips to `assets` once the divider is this close. */
export const TAB_SYNC_MARGIN = 24;

export function scrollTargetFor(tab: LeftTab, offsets: { scene: number; assets: number }): number {
  return tab === "scene" ? Math.max(0, offsets.scene) : Math.max(0, offsets.assets - TAB_ANCHOR_GUTTER);
}

export function tabFromScroll(scrollTop: number, assetsTop: number): LeftTab {
  return scrollTop >= Math.max(0, assetsTop - TAB_SYNC_MARGIN) ? "assets" : "scene";
}

const SAVED_UI_KEYS: Array<keyof UiState> = [
  "activeMapId", "activeLayerId", "tool", "selectedTile", "selection", "cursor", "zoom", "grid", "snap",
  "leftTab", "leftCollapsed", "rightCollapsed", "bottomCollapsed", "lockedLayerIds", "checklistDismissed",
  "assetQuery", "packFilter", "kindFilter",
];

function makeInitialState(): WorkspaceState {
  const base = createInitialState();
  if (typeof window === "undefined") return base;
  const saved = loadDraftSync();
  if (saved) {
    return {
      ...base,
      document: normalizeBundle(saved.record.bundle),
      ui: { ...base.ui, ...(saved.record.ui as Partial<UiState>) },
      restored: true,
      fallback: saved.source === "localstorage",
    };
  }
  const legacy = loadLegacyMap();
  if (legacy) {
    try { return { ...base, document: normalizeBundle(migrateLegacyMap(legacy)), restored: true }; }
    catch { /* damaged legacy draft falls back to the starter course */ }
  }
  return base;
}

export default function App() {
  const { t } = useI18n();
  const { tx, locale } = useEditorI18n();
  const { theme } = useTheme();
  const [state, dispatch] = useReducer(workspaceReducer, undefined, makeInitialState);
  const initialClassic = useMemo(() => loadClassicDraft(), []);
  const [mode, setMode] = useState<EditorMode>("classic");
  const [classicDoc, setClassicDoc] = useState<ClassicDocument>(() => initialClassic?.document ?? createStarterClassic());
  const [classicUi, setClassicUi] = useState<ClassicUi>(() => initialClassic?.ui ?? { tab: "course", levelId: null, dialogueId: null, nodeId: null });
  const [classicDraftId, setClassicDraftId] = useState(() => initialClassic?.draftId ?? classicDraftIdFor("classic-course"));
  const [classicSaveState, setClassicSaveState] = useState<SaveState>(() => initialClassic ? "saved" : "unsaved");
  const [rpgDraftId, setRpgDraftId] = useState(() => loadDraftSync()?.record.draftId ?? "local-draft");
  const [classicPublishOpen, setClassicPublishOpen] = useState(false);
  const [mediaState, setMediaState] = useState<{ cache: MediaCache | null; error: boolean; loading: boolean }>({ cache: null, error: false, loading: true });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [runPreviewOpen, setRunPreviewOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [pendingResize, setPendingResize] = useState<{ map: EditorMap; impact: ResizeImpact } | null>(null);
  const [resizeCancelToken, setResizeCancelToken] = useState(0);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [remoteIssues, setRemoteIssues] = useState<ValidationIssue[]>([]);
  const [narrow, setNarrow] = useState(false);
  const latest = useRef(state);
  latest.current = state;
  const rpgDraftIdRef = useRef(rpgDraftId);
  rpgDraftIdRef.current = rpgDraftId;
  const classicLatest = useRef({ doc: classicDoc, ui: classicUi, draftId: classicDraftId });
  classicLatest.current = { doc: classicDoc, ui: classicUi, draftId: classicDraftId };
  const bundle = state.document;
  const { ui } = state;
  const map = bundle.maps[ui.activeMapId] ?? Object.values(bundle.maps)[0];
  const selectedEvent = getEvents(bundle).find((event) => event.id === ui.selection.id) ?? null;
  const images = useMediaImages(bundle, mediaState.cache);

  const showNotice = useCallback((kind: Notice["kind"], key: Notice["key"], params?: Record<string, string | number>) => setNotice({ kind, key, params }), []);
  const log = useCallback((text: string, kind: "info" | "success" | "error" = "info") => dispatch({ type: "log", text, kind }), []);

  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const sceneAnchorRef = useRef<HTMLDivElement | null>(null);
  const assetsAnchorRef = useRef<HTMLDivElement | null>(null);
  const syncSuppressedUntil = useRef(0);
  const tabIntent = useRef<LeftTab | null>(null);
  const syncedFromScroll = useRef(false);
  const restorePending = useRef(false);

  const panelOffsets = useCallback(() => ({
    scene: sceneAnchorRef.current?.offsetTop ?? 0,
    assets: assetsAnchorRef.current?.offsetTop ?? 0,
  }), []);

  const scrollToTab = useCallback((tab: LeftTab, behavior: ScrollBehavior) => {
    const container = leftScrollRef.current;
    if (!container) return;
    // A programmatic scroll must not race the tab sync back to the previous section.
    syncSuppressedUntil.current = performance.now() + (behavior === "smooth" ? 800 : 200);
    container.scrollTo({ top: scrollTargetFor(tab, panelOffsets()), behavior });
  }, [panelOffsets]);

  const draftRecord = useCallback((): DraftRecord => {
    const current = latest.current;
    const uiRecord: Record<string, unknown> = {};
    for (const key of SAVED_UI_KEYS) uiRecord[key] = current.ui[key];
    return { schema: 1, draftId: rpgDraftIdRef.current, bundle: current.document, ui: uiRecord, savedAt: new Date().toISOString() };
  }, []);

  useEffect(() => {
    const updateTitle = () => { document.title = t("editor.app.title"); };
    updateTitle();
    // The shared provider also writes document.title in a parent effect; refresh after it.
    const frame = window.requestAnimationFrame(updateTitle);
    return () => window.cancelAnimationFrame(frame);
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      if (latest.current.restored || latest.current.dirty) return;
      try {
        const saved = await loadDraft();
        if (cancelled) return;
        if (saved) {
          const record = saved.record.bundle;
          if (!record?.project?.maps || !record.maps || !record.files) throw new Error("invalid draft");
          dispatch({ type: "load", document: normalizeBundle(record), ui: saved.record.ui as Partial<UiState>, restored: true, fallback: saved.source === "localstorage" });
          setRpgDraftId(saved.record.draftId);
          return;
        }
        const legacy = loadLegacyMap();
        if (legacy) {
          dispatch({ type: "load", document: normalizeBundle(migrateLegacyMap(legacy)), restored: true, fallback: false });
          return;
        }
        dispatch({ type: "load", document: normalizeBundle(createStarterBundle()), restored: false, fallback: false });
      } catch {
        if (!cancelled) {
          dispatch({ type: "load", document: normalizeBundle(createStarterBundle()), restored: false, fallback: false });
          showNotice("error", "cx.notice.restoreFailed");
        }
      }
    }
    void restore();
    return () => { cancelled = true; };
  }, [showNotice]);

  const loadIndex = useCallback(async () => {
    setMediaState((current) => ({ ...current, loading: true, error: false }));
    try {
      const url = new URL("assets/media-index.json", document.baseURI).href;
      const response = await fetch(url, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setMediaState({ cache: buildMediaCache(parseMediaIndex(await response.text())), error: false, loading: false });
    } catch {
      setMediaState({ cache: null, error: true, loading: false });
    }
  }, []);

  useEffect(() => { void loadIndex(); }, [loadIndex]);

  useEffect(() => {
    const update = () => setNarrow(isNarrow(window.innerWidth));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Scroll sync: only the left scroll container moves; the page and canvas stay put.
  useEffect(() => {
    const container = leftScrollRef.current;
    if (!container || ui.leftCollapsed || ui.screen !== "workspace") return;
    let frame = 0;
    const sync = () => {
      frame = 0;
      if (performance.now() < syncSuppressedUntil.current) return;
      const assetsTop = assetsAnchorRef.current?.offsetTop ?? container.scrollHeight;
      const next = tabFromScroll(container.scrollTop, assetsTop);
      if (next !== latest.current.ui.leftTab) {
        syncedFromScroll.current = true;
        dispatch({ type: "ui", patch: { leftTab: next } });
      }
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(sync); };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [dispatch, ui.leftCollapsed, ui.screen]);

  // Restore/expand/external selection: land on the persisted tab without a smooth animation.
  useEffect(() => {
    if (ui.screen !== "workspace" || ui.leftCollapsed) return;
    if (tabIntent.current === ui.leftTab) { tabIntent.current = null; return; }
    if (syncedFromScroll.current) { syncedFromScroll.current = false; return; }
    restorePending.current = true;
    const align = () => {
      scrollToTab(ui.leftTab, "auto");
      const container = leftScrollRef.current;
      if (container && Math.abs(container.scrollTop - scrollTargetFor(ui.leftTab, panelOffsets())) <= 1) restorePending.current = false;
    };
    // The media index loads asynchronously: the first scroll can be clamped by a short scrollHeight.
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      align();
      second = window.requestAnimationFrame(align);
    });
    window.addEventListener("pageshow", align);
    const timeout = window.setTimeout(() => { restorePending.current = false; }, 3000);
    return () => {
      window.cancelAnimationFrame(first);
      if (second) window.cancelAnimationFrame(second);
      window.clearTimeout(timeout);
      window.removeEventListener("pageshow", align);
    };
  }, [ui.leftTab, ui.leftCollapsed, ui.screen, scrollToTab, panelOffsets]);

  useEffect(() => {
    const container = leftScrollRef.current;
    if (!container || ui.leftCollapsed || ui.screen !== "workspace") return;
    const observer = new ResizeObserver(() => {
      if (!restorePending.current || tabIntent.current || syncedFromScroll.current) return;
      const tab = latest.current.ui.leftTab;
      const target = scrollTargetFor(tab, panelOffsets());
      if (Math.abs(container.scrollTop - target) > 1) scrollToTab(tab, "auto");
      else restorePending.current = false;
    });
    observer.observe(container);
    if (sceneAnchorRef.current) observer.observe(sceneAnchorRef.current);
    if (assetsAnchorRef.current) observer.observe(assetsAnchorRef.current);
    return () => observer.disconnect();
  }, [ui.leftCollapsed, ui.screen, panelOffsets, scrollToTab]);

  const bundleText = JSON.stringify(bundle);
  const uiText = JSON.stringify(SAVED_UI_KEYS.map((key) => ui[key]));
  // Server issues describe the preflight snapshot; drop them as soon as the draft changes.
  useEffect(() => { setRemoteIssues([]); }, [bundleText]);
  useEffect(() => {
    const record = draftRecord();
    try {
      localStorage.setItem("codequest-editor-draft-v1", JSON.stringify(record));
      const activeId = record.ui?.activeMapId as string | undefined;
      if (activeId && record.bundle.maps[activeId]) mirrorLegacyMap(JSON.stringify(toLegacyMap(record.bundle, activeId)));
    } catch { /* storage may be disabled */ }
  }, [bundleText, uiText, draftRecord]);

  useEffect(() => {
    if (!state.dirty || ui.screen === "wizard") return;
    const timer = window.setTimeout(async () => {
      dispatch({ type: "saving" });
      const target = await saveDraft(draftRecord());
      if (target === "failed") dispatch({ type: "saveFailed" });
      else {
        dispatch({ type: "saved", fallback: target === "localstorage" });
        log(tx("cx.notice.saved"), "success");
      }
    }, AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [state.dirty, bundleText, uiText, draftRecord, log, tx]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!latest.current.dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  const localIssues = useMemo(() => validateBundle(bundle, mediaState.cache), [bundle, mediaState.cache]);
  const classicIssues = useMemo(() => validateClassicDocument(classicDoc), [classicDoc]);
  const issues = useMemo(() => mode === "classic" ? classicIssues : mergeIssues(localIssues, remoteIssues), [mode, classicIssues, localIssues, remoteIssues]);
  const summary = useMemo(() => summarize(issues), [issues]);
  const activeLayer = map?.layers.find((layer) => layer.id === ui.activeLayerId) ?? map?.layers[0];

  const updateClassic = useCallback((next: ClassicDocument) => {
    setClassicDoc(next);
    setClassicSaveState("unsaved");
  }, []);
  const updateClassicUi = useCallback((patch: Partial<ClassicUi>) => {
    setClassicUi((current) => ({ ...current, ...patch }));
    setClassicSaveState("unsaved");
  }, []);

  useEffect(() => {
    if (classicSaveState !== "unsaved") return;
    const timer = window.setTimeout(() => {
      setClassicSaveState(saveClassicDraft(classicDoc, classicUi, classicDraftId) ? "saved" : "failed");
    }, AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [classicDoc, classicUi, classicDraftId, classicSaveState]);

  function command(label: string, patches: Patch[], mergeKey?: string) {
    dispatch({ type: "command", label, patches, mergeKey });
  }

  function replaceDocument(next: EditorBundle, label: string) {
    command(label, [
      replacePatch(bundle, pathOf("project"), next.project),
      replacePatch(bundle, pathOf("maps"), next.maps),
      replacePatch(bundle, pathOf("tilesets"), next.tilesets),
      replacePatch(bundle, pathOf("files"), next.files),
    ]);
  }

  function mutateMap(label: string, transform: (current: NonNullable<typeof map>) => NonNullable<typeof map>, mergeKey?: string) {
    if (!map || ui.screen === "wizard") return;
    const next = transform(map);
    if (next === map) return;
    command(label, [replacePatch(bundle, pathOf("maps", map.id), next)], mergeKey);
  }

  function toolValue(erase: boolean) {
    if (!ui.selectedTile) return null;
    const layer = map?.layers.find((item) => item.id === (ui.tool === "collision" ? collisionLayer(map)?.id : ui.activeLayerId));
    if (layer?.kind === "collision" || ui.tool === "collision") return erase ? 0 : 1;
    return erase ? null : ui.selectedTile;
  }

  function layerIdForDrawing(): string {
    return ui.tool === "collision" ? collisionLayer(map!)?.id ?? "collision" : ui.activeLayerId;
  }

  function handleStroke(cells: CanvasCell[], erase: boolean, strokeId: string) {
    const layerId = layerIdForDrawing();
    mutateMap(ui.tool === "collision" ? tx("cx.mode.collision") : erase ? tx("cx.mode.eraser") : tx("cx.mode.brush"),
      (current) => paintCells(current, layerId, cells, toolValue(erase)), `stroke:${strokeId}`);
  }

  function handleRectangle(start: CanvasCell, end: CanvasCell, erase: boolean) {
    const layerId = layerIdForDrawing();
    mutateMap(tx("cx.mode.rectangle"), (current) => paintCells(current, layerId, rectangle(start, end), toolValue(erase)));
  }

  function handleFill(cell: CanvasCell, erase: boolean) {
    const layerId = layerIdForDrawing();
    mutateMap(tx("cx.mode.fill"), (current) => fillArea(current, layerId, cell, toolValue(erase)));
  }

  function handlePlace(cell: CanvasCell) {
    if (!map) return;
    const eventId = uniqueId("event", [...getEvents(bundle).map((event) => event.id), ...map.objects.map((object) => object.eventId)]);
    const objectId = uniqueId("obj", map.objects.map((object) => object.id));
    const event = makeEvent(eventId, tx("editor.event.defaultName", { count: getEvents(bundle).length + 1 }));
    const nextMap = addObject(map, { id: objectId, eventId, kind: "point", x: cell.x, y: cell.y });
    command(tx("cx.mode.event"), [
      replacePatch(bundle, pathOf("maps", map.id), nextMap),
      replacePatch(bundle, pathOf("files", `events/${eventId}.json`), JSON.stringify(event, null, 2)),
    ]);
    dispatch({ type: "ui", patch: { selection: { kind: "event", id: eventId }, tool: "select" } });
    log(tx("cx.notice.eventAdded"), "success");
  }

  function handleZone(start: CanvasCell, end: CanvasCell) {
    if (!map) return;
    const eventId = uniqueId("event", getEvents(bundle).map((event) => event.id));
    const objectId = uniqueId("obj", map.objects.map((object) => object.id));
    const width = Math.abs(start.x - end.x) + 1;
    const height = Math.abs(start.y - end.y) + 1;
    const event: EventFile = {
      ...makeEvent(eventId, tx("cx.mode.zone")),
      trigger: { on: "enterZone" },
      blocks: [{ id: `b-${eventId}`, type: "dialog", text: tx("editor.event.defaultName", { count: 1 }) }],
    };
    const nextMap = addObject(map, { id: objectId, eventId, kind: "zone", x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width, height });
    command(tx("cx.mode.zone"), [
      replacePatch(bundle, pathOf("maps", map.id), nextMap),
      replacePatch(bundle, pathOf("files", `events/${eventId}.json`), JSON.stringify(event, null, 2)),
    ]);
    dispatch({ type: "ui", patch: { selection: { kind: "event", id: eventId }, tool: "select" } });
    log(tx("cx.notice.zoneCreated"), "success");
  }

  function handleSelect(cell: CanvasCell) {
    if (!map) return;
    const object = objectAt(map, cell.x, cell.y);
    if (object) {
      dispatch({ type: "ui", patch: { selection: { kind: "event", id: object.eventId } } });
      return;
    }
    const value = activeLayer?.data[cell.y * map.width + cell.x];
    if (value && typeof value === "object") dispatch({ type: "ui", patch: { selection: { kind: "tile", id: value.tileKey }, selectedTile: value } });
    else dispatch({ type: "ui", patch: { selection: { kind: "map", id: map.id } } });
  }

  function handleDelete(cell: CanvasCell) {
    if (!map) return;
    const object = objectAt(map, cell.x, cell.y);
    if (!object) return;
    mutateMap(tx("editor.actions.deleteEvent"), (current) => removeObject(current, object.id));
    dispatch({ type: "ui", patch: { selection: { kind: "map", id: map.id } } });
  }

  function licenseBlockText(asset: MediaAsset, problem: ReturnType<typeof licenseProblemDetail>): string {
    if (!problem) return "";
    if (problem.code === "unknown") return tx("cx.asset.licenseUnknown", { license: asset.license || "—" });
    const labels = locale === "zh" ? { author: "作者", source: "来源", license: "许可" } : { author: "author", source: "source", license: "license" };
    return tx("cx.asset.licenseAttribution", {
      license: asset.license,
      fields: problem.missing.map((item) => labels[item]).join(locale === "zh" ? "、" : " / "),
    });
  }

  /** Clicking a tilesheet imports every indexed slice; clicking a tile imports just that one. */
  function selectAsset(asset: MediaAsset): TileRef | null {
    const cache = mediaState.cache;
    const pack = cache?.packs.get(asset.pack);
    const problem = licenseProblemDetail(asset, bundle, pack);
    if (problem) {
      log(`${tx("cx.notice.blockedLicense")} · ${licenseBlockText(asset, problem)}`, "error");
      return null;
    }
    if (!cache || !isPaintableAsset(asset)) {
      log(`${tx("cx.asset.tileSelected")}: ${asset.id}`);
      return null;
    }
    const patches: Patch[] = [];
    const registration = licenseRegistration(asset, bundle, pack);
    if (registration) patches.push(registration.patch);
    const isSheet = asset.kind === "tilesheet";
    const sheetPath = isSheet ? asset.path : asset.atlas?.sheet;
    const sheetAsset = sheetPath ? cache.byPath.get(sheetPath) ?? (isSheet ? asset : undefined) : undefined;
    let slices: TileSlice[] = [];
    let autoSliced = false;
    if (sheetPath && sheetAsset) {
      const indexed = sheetSlices(cache, sheetPath).map((slice) => ({
        tileKey: slice.id, x: slice.atlas!.x, y: slice.atlas!.y, w: slice.atlas!.w, h: slice.atlas!.h,
      }));
      slices = isSheet ? indexed : indexed.filter((slice) => slice.tileKey === asset.id);
      if (!slices.length) {
        const grid = probeSheetGrid(sheetAsset);
        if (grid) { slices = synthesizedSlices(sheetAsset, grid); autoSliced = true; }
      }
      if (!slices.length) {
        log(`${tx("cx.asset.noSlices")}: ${sheetAsset.id}`, "error");
        return null;
      }
    } else {
      slices = [{
        tileKey: asset.id, x: asset.atlas?.x ?? 0, y: asset.atlas?.y ?? 0,
        w: asset.atlas?.w ?? asset.width ?? 16, h: asset.atlas?.h ?? asset.height ?? 16,
      }];
    }
    const tilesetId = sheetPath ? tilesetIdForSheet(sheetPath) : tilesetIdForAsset(asset);
    const imageMediaId = sheetAsset?.id ?? asset.id;
    const tileset = makeTilesetFromSlices({
      id: tilesetId,
      name: sheetAsset?.kind === "tilesheet" ? `${pack?.name ?? asset.pack} · ${sheetAsset.id.split("/").at(-1)}` : pack?.name ?? asset.pack,
      slices, imageMediaId,
    });
    const existing = bundle.tilesets[tilesetId];
    const reusable = existing && existing.imageMediaId === imageMediaId
      && existing.tileWidth === tileset.tileWidth && existing.tileHeight === tileset.tileHeight;
    const merged: EditorTileset = reusable ? {
      ...existing,
      tiles: [...existing.tiles, ...tileset.tiles.filter((tile) => !existing.tiles.some((item) => item.tileKey === tile.tileKey))],
    } : tileset;
    patches.push(replacePatch(bundle, pathOf("tilesets", tilesetId), merged));
    const meta: ProjectJson["tilesets"][number] = {
      id: tilesetId, name: merged.name, file: `tilesets/${tilesetId}.tsx`,
      tileWidth: merged.tileWidth, tileHeight: merged.tileHeight, imageMediaId,
    };
    const oldMeta = bundle.project.tilesets.find((item) => item.id === tilesetId);
    if (!oldMeta) patches.push(replacePatch(bundle, pathOf("project", "tilesets"), [...bundle.project.tilesets, meta]));
    else if (oldMeta.tileWidth !== meta.tileWidth || oldMeta.tileHeight !== meta.tileHeight || oldMeta.imageMediaId !== imageMediaId) {
      patches.push(replacePatch(bundle, pathOf("project", "tilesets"), bundle.project.tilesets.map((item) => item.id === tilesetId ? meta : item)));
    }
    const ref = { tilesetId, tileKey: slices[0].tileKey };
    dispatch({ type: "ui", patch: { selectedTile: ref, selection: { kind: "tile", id: ref.tileKey }, tool: "brush", leftTab: "assets" } });
    if (autoSliced) {
      showNotice("info", "cx.asset.autoSliced", { count: slices.length });
      log(`${tx("cx.asset.autoSliced", { count: slices.length })}: ${sheetAsset!.id}`, "info");
    }
    if (patches.length) command(tx("cx.asset.addTileset"), patches);
    return ref;
  }

  /** Dropping a tilesheet imports its tileset and paints one indexed slice, never the whole sheet. */
  function handleAssetDrop(assetId: string, cell: CanvasCell) {
    const asset = mediaState.cache?.byId.get(assetId);
    if (!asset || !map || ui.screen === "wizard") return;
    const ref = selectAsset(asset);
    if (!ref) return;
    mutateMap(tx("cx.mode.brush"), (current) => paintCells(current, ui.activeLayerId, [cell], ref));
  }

  function handleAddMap() {
    const id = uniqueId("map", Object.keys(bundle.maps));
    const next = addMapToBundle(bundle, id, `地图 ${Object.keys(bundle.maps).length + 1}`);
    replaceDocument(next, tx("cx.scene.addMap"));
    dispatch({ type: "ui", patch: { activeMapId: id, selection: { kind: "map", id }, cursor: { x: 0, y: 0 } } });
    log(tx("cx.notice.mapAdded"), "success");
  }

  function handleDeleteMap(id: string) {
    try {
      const next = removeMap(bundle, id);
      replaceDocument(next, tx("cx.scene.deleteMap"));
      const first = Object.keys(next.maps)[0];
      dispatch({ type: "ui", patch: { activeMapId: first, selection: { kind: "map", id: first } } });
      log(tx("cx.notice.mapRemoved"), "success");
    } catch (error) {
      log(error instanceof Error ? error.message : String(error), "error");
    }
  }

  function layerAction(action: "add" | "remove" | "up" | "down" | "visible" | "lock", id: string) {
    if (action === "add") {
      if (id === "events") { dispatch({ type: "ui", patch: { tool: "event" } }); return; }
      const layerId = uniqueId("detail", map?.layers.map((layer) => layer.id) ?? []);
      mutateMap(tx("cx.scene.addLayer"), (current) => addLayer(current, layerId, layerId, "tiles"));
      dispatch({ type: "ui", patch: { activeLayerId: layerId, selection: { kind: "layer", id: layerId } } });
      return;
    }
    if (!map) return;
    if (action === "remove") {
      try {
        mutateMap(tx("cx.scene.removeLayer"), (current) => removeLayer(current, id));
        dispatch({ type: "ui", patch: { activeLayerId: "ground", selection: { kind: "map", id: map.id } } });
      } catch (error) { log(error instanceof Error ? error.message : String(error), "error"); }
      return;
    }
    if (action === "up" || action === "down") {
      mutateMap(tx("cx.scene.layerUp"), (current) => moveLayer(current, id, action === "up" ? -1 : 1));
      return;
    }
    if (action === "visible") {
      const layer = map.layers.find((item) => item.id === id);
      if (layer) mutateMap(tx("cx.scene.visible"), (current) => updateLayer(current, id, { visible: !layer.visible }));
      return;
    }
    const locked = ui.lockedLayerIds.includes(id);
    dispatch({ type: "ui", patch: { lockedLayerIds: locked ? ui.lockedLayerIds.filter((item) => item !== id) : [...ui.lockedLayerIds, id] } });
  }

  function setSpawn(x: number, y: number) {
    command(tx("cx.panel.spawn"), [replacePatch(bundle, pathOf("project", "start", "spawn"), { x, y })]);
  }

  function setProject(patch: Partial<ProjectJson>) {
    command(tx("cx.inspector.map"), [replacePatch(bundle, pathOf("project"), {
      ...bundle.project, ...patch, updatedAt: new Date().toISOString(),
    })]);
  }

  /** Bypasses the impact check so confirming a shrink never opens the dialog twice. */
  function applyMapSize(next: NonNullable<typeof map>) {
    if (!map) return;
    try {
      const resized = updateMapSize(map, { ...next, name: next.name || map.name });
      command(tx("cx.inspector.apply"), [replacePatch(bundle, pathOf("maps", map.id), resized)]);
    } catch (error) { log(error instanceof Error ? error.message : String(error), "error"); }
  }

  function setMap(next: NonNullable<typeof map>) {
    if (!map) return;
    const spawn = bundle.project.start.mapId === map.id ? bundle.project.start.spawn : undefined;
    const impact = resizeImpact(map, next.width, next.height, spawn);
    if (impact.total > 0) {
      setPendingResize({ map: { ...next, name: next.name || map.name }, impact });
      return;
    }
    applyMapSize(next);
  }

  function confirmResize() {
    if (!pendingResize) return;
    const draft = pendingResize.map;
    setPendingResize(null);
    applyMapSize(draft);
  }

  const cancelResize = useCallback(() => {
    setPendingResize(null);
    setResizeCancelToken((value) => value + 1);
  }, []);

  function setEvent(event: EventFile, coords?: { x: number; y: number }) {
    const patches: Patch[] = [];
    const oldId = ui.selection.id;
    if (map) {
      const objects = map.objects.map((object) => object.eventId === oldId
        ? { ...object, eventId: event.id, ...(coords ? { x: coords.x, y: coords.y } : {}) }
        : object);
      patches.push(replacePatch(bundle, pathOf("maps", map.id), { ...map, objects }));
    }
    if (event.id !== oldId && bundle.files[`events/${oldId}.json`] !== undefined) {
      patches.push(removeKeyPatch(bundle, pathOf("files", `events/${oldId}.json`)));
    }
    patches.push(replacePatch(bundle, pathOf("files", `events/${event.id}.json`), JSON.stringify(event, null, 2)));
    command(tx("editor.actions.saveEvent"), patches);
    if (event.id !== oldId) dispatch({ type: "ui", patch: { selection: { kind: "event", id: event.id } } });
  }

  function patchObject(patch: Record<string, unknown>) {
    if (!map) return;
    const matchEventId = typeof patch.matchEventId === "string" ? patch.matchEventId : null;
    const object = map.objects.find((item) => matchEventId ? item.eventId === matchEventId
      : ui.selection.kind === "event" ? item.eventId === ui.selection.id : item.id === ui.selection.id);
    if (!object) return;
    const { matchEventId: _ignored, ...changes } = patch;
    void _ignored;
    mutateMap(tx("cx.inspector.object"), (current) => updateObject(current, object.id, changes));
  }

  function setTileCollision(ref: { tilesetId: string; tileKey: string }, collision: boolean) {
    const tileset = bundle.tilesets[ref.tilesetId];
    if (!tileset) return;
    command(tx("cx.inspector.tileCollision"), [replacePatch(bundle, pathOf("tilesets", ref.tilesetId), {
      ...tileset,
      tiles: tileset.tiles.map((tile) => tile.tileKey === ref.tileKey ? { ...tile, collision } : tile),
    })]);
  }

  function deleteEvent() {
    if (!map || ui.selection.kind !== "event") return;
    const eventId = ui.selection.id;
    const patches: Patch[] = [];
    patches.push(replacePatch(bundle, pathOf("maps", map.id), { ...map, objects: map.objects.filter((object) => object.eventId !== eventId) }));
    if (bundle.files[`events/${eventId}.json`] !== undefined) {
      patches.push(removeKeyPatch(bundle, pathOf("files", `events/${eventId}.json`)));
    }
    command(tx("editor.actions.deleteEvent"), patches);
    dispatch({ type: "ui", patch: { selection: { kind: "map", id: map.id } } });
  }

  function exportMap() {
    try {
      const json = JSON.stringify(exportTiledJson(bundle, ui.activeMapId), null, 2);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${ui.activeMapId}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showNotice("success", "editor.notice.exported");
    } catch (error) { log(error instanceof Error ? error.message : String(error), "error"); }
  }

  async function importFile(file: File) {
    if (file.size > 5 * 1024 * 1024) { showNotice("error", "editor.error.fileTooLarge"); return; }
    try {
      const text = await file.text();
      let result;
      try { result = parseTiledJson(text, bundle); }
      catch (error) {
        if (error instanceof SyntaxError) { showNotice("error", "editor.error.invalidJson"); return; }
        throw error;
      }
      const next: EditorBundle = normalizeBundle({ ...bundle, ...result.bundle });
      replaceDocument(next, tx("cx.notice.imported"));
      const firstId = Object.keys(result.bundle.maps)[0];
      dispatch({ type: "ui", patch: { activeMapId: firstId, selection: { kind: "map", id: firstId } } });
      showNotice("success", "editor.notice.imported");
      for (const layer of result.unmappedLayers) log(`${tx("cx.notice.imported")} · ${layer}`);
    } catch (error) { log(error instanceof Error ? error.message : String(error), "error"); }
  }

  function switchMode(next: EditorMode) {
    if (next === mode) return;
    setMode(next);
    dispatch({ type: "ui", patch: { screen: "workspace", issuesOpen: false } });
  }

  async function importClassic(file: File) {
    if (file.size > 8 * 1024 * 1024) { showNotice("error", "editor.error.fileTooLarge"); return; }
    try {
      const next = parseClassicImport(file.name, await file.text(), classicDoc);
      updateClassic(next);
      updateClassicUi({ tab: "course", levelId: next.course.levelOrder[0] ?? null, dialogueId: Object.keys(next.dialogues)[0] ?? null, nodeId: null });
      showNotice("success", "cx.classic.notice.imported");
      log(`${tx("cx.classic.notice.imported")}: ${file.name}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showNotice("error", "cx.classic.notice.importError", { message });
      log(tx("cx.classic.notice.importError", { message }), "error");
    }
  }

  function exportClassic() {
    try {
      const manifest = {
        schema: CLASSIC_MANIFEST_SCHEMA,
        files: serializeClassic(classicDoc),
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${classicDoc.course.slug || "classic-course"}.classic.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showNotice("success", "cx.classic.notice.exported");
    } catch (error) { log(error instanceof Error ? error.message : String(error), "error"); }
  }

  function jumpToIssue(issue: ValidationIssue) {
    if (mode === "classic") {
      const file = issue.path.split(" → ")[0] ?? "";
      const levelId = /^classic\/levels\/([a-z0-9_-]+)\.json$/.exec(file)?.[1];
      const dialogueId = /^classic\/dialogues\/([a-z0-9_-]+)\.json$/.exec(file)?.[1];
      if (levelId) updateClassicUi({ tab: "levels", levelId, nodeId: null });
      else if (dialogueId) updateClassicUi({ tab: "dialogues", dialogueId, nodeId: null });
      else updateClassicUi({ tab: "course", nodeId: null });
      dispatch({ type: "ui", patch: { focusedIssue: issue.code } });
      return;
    }
    const [file] = issue.path.split(" → ");
    if (file.endsWith(".tmx")) {
      const id = file.split("/")[1]?.replace(".tmx", "");
      if (id && bundle.maps[id]) dispatch({ type: "ui", patch: { activeMapId: id, selection: { kind: "map", id }, focusedIssue: issue.code } });
    } else if (file.endsWith(".json")) {
      const eventId = file.split("/")[1]?.replace(".json", "");
      if (eventId && getEvents(bundle).some((event) => event.id === eventId)) dispatch({ type: "ui", patch: { selection: { kind: "event", id: eventId }, focusedIssue: issue.code } });
    } else dispatch({ type: "ui", patch: { focusedIssue: issue.code } });
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key === "Enter") {
        event.preventDefault();
        setPreviewOpen(false);
        setRunPreviewOpen(true);
        return;
      }
      if (meta && event.key.toLowerCase() === "z") {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? "redo" : "undo" });
        return;
      }
      if (meta && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveDraft(draftRecord()).then((targetName) => dispatch(targetName === "failed" ? { type: "saveFailed" } : { type: "saved", fallback: targetName === "localstorage" }));
        return;
      }
      if (event.key === "?") { event.preventDefault(); dispatch({ type: "ui", patch: { helpOpen: true } }); return; }
      const tool = TOOL_KEY_MAP[event.key.toLowerCase()];
      if (tool && !meta) { event.preventDefault(); dispatch({ type: "ui", patch: { tool } }); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [draftRecord]);

  function createCourse(info: CourseInfo, template: CourseTemplate, packs: MediaPack[]) {
    const next = projectFromWizard(info, template, packs, mediaState.cache ? cacheToIndex(mediaState.cache) : null);
    setRpgDraftId(`rpgjs:${next.project.id}`);
    dispatch({ type: "reset", document: next });
    setMode("rpgjs");
    setCoursesOpen(false);
    showNotice("success", "cx.notice.created");
  }

  /** Flushes the open course before a selector switch so debounced edits are not lost. */
  async function flushActiveDraft() {
    if (mode === "classic") {
      const current = classicLatest.current;
      saveClassicDraft(current.doc, current.ui, current.draftId);
      return;
    }
    await saveDraft(draftRecord());
  }

  function openStarterClassic(persist = true) {
    const id = `classic-${Date.now().toString(36)}`;
    const next = createStarterClassic({ id, title: tx("cx.courses.newClassicTitle") });
    setMode("classic");
    setClassicDraftId(classicDraftIdFor(id));
    updateClassic(next);
    updateClassicUi({ tab: "course", levelId: next.course.levelOrder[0] ?? null, dialogueId: Object.keys(next.dialogues)[0] ?? null, nodeId: null, teacherContent: undefined });
    setClassicSaveState(persist ? "unsaved" : "saved");
  }

  function newClassicCourse() {
    // Flush before switching so a debounced edit in the previous course is never lost.
    void flushActiveDraft().then(() => {
      openStarterClassic();
      setCoursesOpen(false);
      showNotice("success", "cx.notice.classicCourseCreated");
    });
  }

  async function openNextLocalDraft(kind: CourseSelectorKind) {
    if (kind === "classic") {
      const next = listClassicDrafts()[0];
      const record = next ? loadClassicDraftById(next.draftId) : null;
      if (record) {
        setMode("classic");
        setClassicDraftId(record.draftId);
        setClassicDoc(record.document);
        setClassicUi(record.ui);
        setClassicSaveState("saved");
      } else {
        openStarterClassic(false);
      }
      return;
    }
    const next = (await listDraftSnapshots())[0];
    const loaded = next ? await loadDraftById(next.draftId) : null;
    setMode("rpgjs");
    if (loaded) {
      setRpgDraftId(loaded.record.draftId);
      dispatch({
        type: "load", document: normalizeBundle(loaded.record.bundle),
        ui: loaded.record.ui as Partial<UiState>, restored: true, fallback: loaded.source === "localstorage",
      });
      setRemoteIssues([]);
    } else {
      setRpgDraftId(`rpg-${Date.now().toString(36)}`);
      dispatch({ type: "reset", document: createStarterBundle() });
      dispatch({ type: "saved", fallback: false });
    }
  }

  async function deleteLocalDraft(draft: LocalDraftSummary) {
    const active = draft.kind === "classic"
      ? mode === "classic" && draft.draftId === classicDraftId
      : mode === "rpgjs" && draft.draftId === rpgDraftId;
    if (draft.kind === "classic") clearClassicDraft(draft.draftId);
    else await deleteDraft(draft.draftId);
    if (active) {
      setCoursesOpen(false);
      // Open the next local draft when one remains; otherwise show a fresh, unsaved course.
      // The replacement is deliberately not persisted until the teacher edits it, so the
      // deleted course cannot appear to come back on its own.
      await openNextLocalDraft(draft.kind);
    }
    showNotice("success", "cx.notice.localDraftDeleted", { title: draft.title });
  }

  async function deleteCourse(course: CourseSummary) {
    await editorApi.deleteCourse(course.id);
    const kind = course.kind ?? "rpgjs";
    const active = kind === "classic"
      ? mode === "classic" && classicDraftId === classicDraftIdFor(course.id)
      : mode === "rpgjs" && rpgDraftId === `rpgjs:${course.id}`;
    // The published course and its editor draft share the same identity.
    if (kind === "classic") clearClassicDraft(classicDraftIdFor(course.id));
    else await deleteDraft(`rpgjs:${course.id}`);
    if (active) {
      setCoursesOpen(false);
      await openNextLocalDraft(kind);
    }
    showNotice("success", "cx.notice.courseDeleted", { title: course.title });
  }

  async function startNewRpgjsCourse() {
    await flushActiveDraft();
    setMode("rpgjs");
    dispatch({ type: "ui", patch: { screen: "wizard" } });
    setCoursesOpen(false);
  }

  async function loadCourse(course: CourseSummary) {
    await flushActiveDraft();
    try {
      const detail = await editorApi.course(course.id);
      const kind = course.kind ?? (detail.contentFiles["classic/course.json"] ? "classic" : "rpgjs");
      if (kind === "classic") {
        const document = classicDocumentFromFiles(detail.contentFiles);
        setMode("classic");
        setClassicDraftId(classicDraftIdFor(course.id));
        setClassicDoc(document);
        setClassicUi({
          tab: "course", levelId: document.course.levelOrder[0] ?? null,
          dialogueId: Object.keys(document.dialogues)[0] ?? null, nodeId: null, teacherContent: undefined,
        });
        setClassicSaveState("unsaved");
        showNotice("success", "cx.notice.classicCourseLoaded", { title: document.course.title });
      } else {
        const document = normalizeBundle(bundleFromCourseDetail(detail));
        setMode("rpgjs");
        setRpgDraftId(`rpgjs:${course.id}`);
        dispatch({ type: "load", document, restored: true, fallback: false, dirty: true });
        setRemoteIssues([]);
        showNotice("success", "cx.notice.courseLoaded");
      }
      setCoursesOpen(false);
    } catch (error) {
      showNotice("error", "cx.notice.courseLoadFailed", { message: describeEditorError(error) });
    }
  }

  async function loadLocalDraft(draft: LocalDraftSummary) {
    await flushActiveDraft();
    try {
      if (draft.kind === "classic") {
        const record = loadClassicDraftById(draft.draftId);
        if (!record) throw new Error(tx("cx.notice.draftMissing"));
        setMode("classic");
        setClassicDraftId(record.draftId);
        setClassicDoc(record.document);
        setClassicUi(record.ui);
        setClassicSaveState("saved");
        showNotice("success", "cx.notice.localDraftLoaded", { title: record.document.course.title });
      } else {
        const loaded = await loadDraftById(draft.draftId);
        if (!loaded) throw new Error(tx("cx.notice.draftMissing"));
        setMode("rpgjs");
        setRpgDraftId(loaded.record.draftId);
        dispatch({
          type: "load", document: normalizeBundle(loaded.record.bundle),
          ui: loaded.record.ui as Partial<UiState>, restored: true, fallback: loaded.source === "localstorage",
        });
        setRemoteIssues([]);
        showNotice("success", "cx.notice.localDraftLoaded", { title: loaded.record.bundle.project.title });
      }
      setCoursesOpen(false);
    } catch (error) {
      showNotice("error", "cx.notice.localDraftLoadFailed", { message: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Only called after /media accepted the bytes; the draft stays untouched on failure. */
  function handleMediaImported(result: MediaUploadResponse, licenseInput: MediaLicenseInput, kind: AssetKind) {
    const mediaId = result.mediaId;
    const safeId = mediaId.replace(/[^A-Za-z0-9._-]+/g, "-");
    const licenseId = `lic-${safeId}`;
    const licenseEntry: LicenseEntry = {
      schemaVersion: 1,
      id: licenseId,
      asset: mediaId,
      license: licenseInput.license,
      author: licenseInput.author,
      source: licenseInput.source,
      ...(licenseInput.evidence ? { evidence: licenseInput.evidence } : {}),
      registeredAt: new Date().toISOString(),
    };
    const patches: Patch[] = [
      replacePatch(bundle, pathOf("files", `licenses/${licenseId}.json`), JSON.stringify(licenseEntry, null, 2)),
    ];
    if (["tile", "tilesheet", "ui"].includes(kind)) {
      const tilesetId = `ts-${safeId}`;
      const existing: EditorTileset | undefined = bundle.tilesets[tilesetId];
      const tileset: EditorTileset = existing ?? {
        schemaVersion: 1,
        id: tilesetId,
        name: mediaId,
        tileWidth: 16,
        tileHeight: 16,
        imageMediaId: mediaId,
        columns: 1,
        rows: 1,
        tiles: [{ tileKey: mediaId, x: 0, y: 0, collision: false }],
      };
      patches.push(replacePatch(bundle, pathOf("tilesets", tilesetId), tileset));
      if (!bundle.project.tilesets.some((meta) => meta.id === tilesetId)) {
        patches.push(replacePatch(bundle, pathOf("project", "tilesets"), [...bundle.project.tilesets, {
          id: tilesetId, name: mediaId, file: `tilesets/${tilesetId}.tsx`,
          tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight, imageMediaId: mediaId,
        }]));
      }
      dispatch({ type: "ui", patch: { selectedTile: { tilesetId, tileKey: tileset.tiles[0]?.tileKey ?? mediaId }, selection: { kind: "tile", id: mediaId }, tool: "brush", leftTab: "assets" } });
    }
    command(tx("cx.asset.import"), patches);

    const index = mediaState.cache ? cacheToIndex(mediaState.cache) : {
      version: 1 as const, generatedAt: new Date().toISOString(), packs: [], assets: [],
    };
    const packId = "uploads";
    if (!index.packs.some((pack) => pack.id === packId)) {
      index.packs.push({ id: packId, name: "uploads", license: licenseInput.license, source: licenseInput.source });
    }
    const asset: MediaAsset = {
      id: mediaId,
      kind,
      path: result.path,
      mime: mimeFromMediaPath(result.path),
      sha256: result.sha256,
      pack: packId,
      license: licenseInput.license,
      tags: ["uploaded"],
    };
    const assets = index.assets.filter((item) => item.id !== mediaId);
    assets.push(asset);
    setMediaState((current) => ({ ...current, cache: buildMediaCache({ ...index, assets }) }));
    showNotice("success", "cx.notice.mediaImported");
    log(`${tx("cx.asset.import")}: ${mediaId}`, "success");
  }

  return (
    <div className={`editor-app${mode === "classic" ? " is-classic" : ""}`}>
      <a className="skip-link" href="#editor-main">{t("editor.skipToContent")}</a>
      <TopBar
        project={bundle.project}
        mode={mode}
        onMode={switchMode}
        displayTitle={mode === "classic" ? classicDoc.course.title : undefined}
        saveState={mode === "classic" ? classicSaveState : state.saveState}
        errors={summary.errors}
        warnings={summary.warnings}
        onValidate={() => {
          dispatch({ type: "ui", patch: { issuesOpen: true } });
          if (mode === "classic") {
            log(summary.errors
              ? tx("cx.classic.notice.invalid", { count: summary.errors })
              : tx("cx.classic.notice.valid", {
                levels: classicDoc.course.levelOrder.length,
                dialogues: Object.keys(classicDoc.dialogues).length,
                nodes: Object.values(classicDoc.dialogues).reduce((total, item) => total + item.nodes.length, 0),
              }), summary.errors ? "error" : "success");
          } else log(`${tx("cx.top.validate")}: ${summary.errors} / ${summary.warnings}`, summary.errors ? "error" : "success");
        }}
        onPreview={() => setPreviewOpen(true)}
        onRunPreview={() => { setPreviewOpen(false); setRunPreviewOpen(true); }}
        onCourses={() => setCoursesOpen(true)}
        onPublish={() => mode === "classic" ? setClassicPublishOpen(true) : setPublishOpen(true)}
        onHelp={() => dispatch({ type: "ui", patch: { helpOpen: true } })}
        onNewCourse={() => {
          if (mode === "classic") newClassicCourse();
          else {
            dispatch({ type: "ui", patch: { screen: "wizard" } });
          }
        }}
        onReset={() => {
          if (mode === "classic") {
            const reset = createStarterClassic({
              id: classicDoc.course.id, slug: classicDoc.course.slug, title: classicDoc.course.title,
            });
            updateClassic(reset);
            updateClassicUi({ tab: "course", levelId: reset.course.levelOrder[0] ?? null, dialogueId: Object.keys(reset.dialogues)[0] ?? null, nodeId: null, teacherContent: undefined });
          } else { dispatch({ type: "reset", document: createStarterBundle() }); log(tx("cx.top.reset")); }
        }}
        onRetrySave={() => {
          if (mode === "classic") setClassicSaveState(saveClassicDraft(classicDoc, classicUi, classicDraftId) ? "saved" : "failed");
          else void saveDraft(draftRecord()).then((target) => dispatch(target === "failed" ? { type: "saveFailed" } : { type: "saved", fallback: target === "localstorage" }));
        }}
        onImport={(file) => void (mode === "classic" ? importClassic(file) : importFile(file))}
        onExport={() => mode === "classic" ? exportClassic() : exportMap()}
      />
      {notice && <div className={`notice notice-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
        <span>{tx(notice.key, notice.params)}</span>
        <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label={t("editor.actions.close")}>×</button>
      </div>}
      {ui.screen === "wizard" && mode === "rpgjs" ? (
        <Wizard packs={mediaState.cache ? [...mediaState.cache.packs.values()] : []} onCreate={createCourse} onCancel={() => dispatch({ type: "ui", patch: { screen: "workspace" } })} />
      ) : mode === "classic" ? (
        <main id="editor-main" className="classic-main">
          <ClassicEditor doc={classicDoc} ui={classicUi} issues={issues} onDoc={updateClassic} onUi={updateClassicUi} />
        </main>
      ) : (
        <div className={workspaceClass(ui.leftCollapsed, ui.rightCollapsed)}>
          {!ui.leftCollapsed ? <aside className="left-panel" aria-label={tx("cx.panel.scene")}>
            <div className="panel-tabs" role="tablist">
              {(["scene", "assets"] as const).map((tab) => (
                <button type="button" role="tab" key={tab} aria-selected={ui.leftTab === tab} className={ui.leftTab === tab ? "is-active" : ""} onClick={() => {
                  tabIntent.current = tab;
                  scrollToTab(tab, "smooth");
                  dispatch({ type: "ui", patch: { leftTab: tab } });
                }} data-testid={`tab-${tab}`}>{tx(`cx.panel.${tab}` as "cx.panel.scene")}</button>
              ))}
              <button type="button" className="icon-button collapse-button" onClick={() => dispatch({ type: "ui", patch: { leftCollapsed: true } })} aria-label={tx("cx.tool.collapseLeft")} data-testid="collapse-left"><PanelLeftClose size={15} /></button>
            </div>
            <div className="left-scroll" ref={leftScrollRef}>
              <div className="left-panel-anchor" id="panel-scene" ref={sceneAnchorRef}>
                <ScenePanel
                  bundle={bundle} ui={ui}
                  onSelectMap={(id) => dispatch({ type: "ui", patch: { activeMapId: id, selection: { kind: "map", id }, cursor: { x: 0, y: 0 } } })}
                  onAddMap={handleAddMap} onDeleteMap={handleDeleteMap}
                  onSelectLayer={(id) => dispatch({ type: "ui", patch: { activeLayerId: id, selection: { kind: "layer", id } } })}
                  onLayerAction={layerAction}
                  onSelectEvent={(id) => dispatch({ type: "ui", patch: { selection: { kind: "event", id }, tool: "select" } })}
                  onSetSpawn={setSpawn}
                />
              </div>
              <div className="left-panel-anchor" id="panel-assets" ref={assetsAnchorRef}>
                <AssetPanel
                  bundle={bundle} media={mediaState.cache} indexError={mediaState.error ? "load" : null}
                  query={ui.assetQuery} packFilter={ui.packFilter} kindFilter={ui.kindFilter} selectedTile={ui.selectedTile}
                  onQuery={(value) => dispatch({ type: "ui", patch: { assetQuery: value } })}
                  onPack={(value) => dispatch({ type: "ui", patch: { packFilter: value } })}
                  onKind={(value) => dispatch({ type: "ui", patch: { kindFilter: value } })}
                  onRetry={() => void loadIndex()}
                  onSelectAsset={selectAsset}
                  onSelectTileRef={(ref) => dispatch({ type: "ui", patch: { selectedTile: ref, selection: { kind: "tile", id: ref.tileKey }, tool: "brush", leftTab: "assets" } })}
                  onSelectPlaceholder={(gid) => dispatch({ type: "ui", patch: { selectedTile: { tilesetId: "placeholder", tileKey: String(gid) }, selection: { kind: "tile", id: String(gid) }, tool: "brush" } })}
                  onImported={handleMediaImported}
                />
              </div>
            </div>
          </aside> : <button type="button" className="panel-reopen" onClick={() => dispatch({ type: "ui", patch: { leftCollapsed: false } })} aria-label={tx("cx.tool.collapseLeft")} data-testid="reopen-left"><PanelLeftOpen size={16} /></button>}

          <main className="center-panel">
            {!ui.checklistDismissed && <div className="checklist" role="note">
              <strong>{tx("cx.checklist.title")}</strong>
              <span>{tx("cx.checklist.1")} → {tx("cx.checklist.2")} → {tx("cx.checklist.3")} → {tx("cx.checklist.4")}</span>
              <button type="button" className="icon-button" onClick={() => dispatch({ type: "ui", patch: { checklistDismissed: true } })} aria-label={tx("cx.checklist.dismiss")}>×</button>
            </div>}
            <ModeToolbar
              tool={ui.tool} grid={ui.grid} snap={ui.snap} zoom={ui.zoom}
              canUndo={state.history.past.length > 0} canRedo={state.history.future.length > 0}
              onTool={(tool) => dispatch({ type: "ui", patch: { tool } })}
              onGrid={() => dispatch({ type: "ui", patch: { grid: !ui.grid } })}
              onSnap={() => dispatch({ type: "ui", patch: { snap: !ui.snap } })}
              onZoom={(zoom) => dispatch({ type: "ui", patch: { zoom } })}
              onUndo={() => dispatch({ type: "undo" })}
              onRedo={() => dispatch({ type: "redo" })}
            />
            <div id="editor-main" className="canvas-stage" aria-label={tx("editor.canvas.label", { width: map?.width ?? 0, height: map?.height ?? 0 })}>
              {map && <MapCanvas
                map={map} bundle={bundle} tool={ui.tool} activeLayerId={ui.activeLayerId}
                selectedTile={ui.selectedTile} selectedObjectId={ui.selection.kind === "event" ? ui.selection.id : null}
                cursor={ui.cursor} zoom={ui.zoom} grid={ui.grid} lockedLayerIds={ui.lockedLayerIds} images={images} theme={theme}
                onStroke={handleStroke} onRectangle={handleRectangle} onFill={handleFill} onAssetDrop={handleAssetDrop}
                onPlace={handlePlace} onZone={handleZone} onSelect={handleSelect} onDelete={handleDelete}
                onCursor={(cell) => dispatch({ type: "ui", patch: { cursor: cell } })}
                onStatus={(text) => log(text)}
              />}
            </div>
            <p id="canvas-help" className="canvas-help">
              <span>{activeLayer?.kind === "collision" ? tx("editor.hint.collision") : tx("editor.hint.tiles")}</span>
              <SectionHelp anchor="editor-collision" section={tx("editor.layers.collision")} />
            </p>
          </main>

          {!ui.rightCollapsed ? <aside className="right-panel" aria-label={tx("cx.inspector.event")}>
            <button type="button" className="icon-button collapse-button" onClick={() => dispatch({ type: "ui", patch: { rightCollapsed: true } })} aria-label={tx("cx.tool.collapseRight")}><PanelRightClose size={15} /></button>
            <Inspector
              bundle={bundle} ui={ui} map={map} event={selectedEvent}
              resizeCancelToken={resizeCancelToken}
              onEvent={setEvent} onEventDelete={deleteEvent}
              onMap={setMap}
              onLayer={(id, patch) => mutateMap(tx("cx.inspector.layer"), (current) => updateLayer(current, id, patch))}
              onTileCollision={setTileCollision}
              onObject={patchObject}
              onDeleteObject={handleDelete}
              onProject={setProject}
              onLog={(text) => log(text, "error")}
            />
          </aside> : <button type="button" className="panel-reopen panel-reopen-right" onClick={() => dispatch({ type: "ui", patch: { rightCollapsed: false } })} aria-label={tx("cx.tool.collapseRight")}><PanelRightOpen size={16} /></button>}
        </div>
      )}
      <StatusBar
        cursor={ui.cursor} zoom={ui.zoom}
        blocked={Boolean(map && isBlocked(bundle, map, ui.cursor.x, ui.cursor.y))}
        summary={summary} issues={issues} log={state.log}
        issuesOpen={ui.issuesOpen} collapsed={ui.bottomCollapsed}
        onToggleIssues={() => dispatch({ type: "ui", patch: { issuesOpen: !ui.issuesOpen } })}
        onToggleCollapsed={() => dispatch({ type: "ui", patch: { bottomCollapsed: !ui.bottomCollapsed } })}
        onIssue={jumpToIssue}
      />
      {ui.helpOpen && <HelpDialog onClose={() => dispatch({ type: "ui", patch: { helpOpen: false } })} />}
      {pendingResize && <ResizeConfirmDialog
        impact={pendingResize.impact} width={pendingResize.map.width} height={pendingResize.map.height}
        onCancel={cancelResize} onConfirm={confirmResize}
      />}
      {coursesOpen && <CourseBrowser
        mode={mode}
        currentDraftId={mode === "classic" ? classicDraftId : rpgDraftId}
        onClose={() => setCoursesOpen(false)}
        onLoad={(course) => loadCourse(course)}
        onLoadLocal={(draft) => loadLocalDraft(draft)}
        onDeleteLocal={(draft) => deleteLocalDraft(draft)}
        onDeleteRemote={(course) => deleteCourse(course)}
        onNew={(kind) => {
          if (kind === "classic") newClassicCourse();
          else void startNewRpgjsCourse();
        }}
      />}
      {classicPublishOpen && <ClassicPublishDialog
        doc={classicDoc}
        errors={summary.errors}
        onClose={() => setClassicPublishOpen(false)}
      />}
      {publishOpen && <PublishDialog
        bundle={bundle}
        onClose={() => setPublishOpen(false)}
        onIssues={(next) => setRemoteIssues(next)}
        onPublished={(version, publishedAt) => log(`${tx("cx.publish.success")}: ${version} · ${publishedAt}`, "success")}
      />}
      {runPreviewOpen && <PreviewOverlay bundle={bundle} images={images} onClose={() => setRunPreviewOpen(false)} />}
      {previewOpen && <div className="preview-backdrop" role="dialog" aria-modal="true" aria-label={tx("cx.top.preview")} onPointerDown={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
        <section className="preview-modal">
          <div className="section-heading"><h2>{tx("cx.top.preview")}</h2><button type="button" className="icon-button" onClick={() => setPreviewOpen(false)} aria-label={tx("cx.help.close")}>×</button></div>
          {getEvents(bundle).map((event) => <ScriptPreview key={event.id} event={event} />)}
        </section>
      </div>}
      {narrow && <div className="narrow-overlay" role="status">
        <div><h2>{tx("cx.narrow.title")}</h2><p>{tx("cx.narrow.body")}</p></div>
      </div>}
    </div>
  );
}

function cacheToIndex(cache: MediaCache): MediaIndex {
  return { version: 1, generatedAt: new Date().toISOString(), packs: [...cache.packs.values()], assets: [...cache.byId.values()] };
}

function mimeFromMediaPath(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  const types: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
    svg: "image/svg+xml", gif: "image/gif", ogg: "audio/ogg", mp3: "audio/mpeg",
    wav: "audio/wav", woff2: "font/woff2",
  };
  return types[extension] ?? "application/octet-stream";
}
