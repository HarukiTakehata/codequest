import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "@codequest/i18n";
import { describe, expect, it } from "vitest";
import { AssetPanel } from "../../apps/editor/src/components/AssetPanel";
import { Inspector } from "../../apps/editor/src/components/Inspector";
import { ModeToolbar } from "../../apps/editor/src/components/ModeToolbar";
import { PublishDialog } from "../../apps/editor/src/components/PublishDialog";
import { ScenePanel } from "../../apps/editor/src/components/ScenePanel";
import { SectionHelp } from "../../apps/editor/src/components/SectionHelp";
import { StatusBar } from "../../apps/editor/src/components/StatusBar";
import { TopBar } from "../../apps/editor/src/components/TopBar";
import { Wizard } from "../../apps/editor/src/components/Wizard";
import { PreviewOverlay } from "../../apps/editor/src/preview/PreviewOverlay";
import { createStarterBundle, getEvents } from "../../apps/editor/src/model/project";
import { initialUi } from "../../apps/editor/src/state/workspace";
import { ThemeProvider } from "../../apps/editor/src/theme/ThemeProvider";

const noop = () => {};
const bundle = createStarterBundle();
const ui = initialUi(bundle);
const map = bundle.maps[ui.activeMapId];
const event = getEvents(bundle)[0] ?? null;
const render = (node: ReactElement) => renderToStaticMarkup(h(I18nProvider, { initialLocale: "zh" },
  h(ThemeProvider, { defaultTheme: "light" }, node)));

const inspectorProps = {
  bundle, ui, map, event, resizeCancelToken: 0, onEvent: noop, onEventDelete: noop, onMap: noop, onLayer: noop,
  onTileCollision: noop, onObject: noop, onDeleteObject: noop, onProject: noop, onLog: noop,
};

const panels: ReactElement[] = [
  h(TopBar, {
    project: bundle.project, mode: "rpgjs", onMode: noop,
    saveState: "saved", errors: 0, warnings: 0, onValidate: noop,
    onPreview: noop, onRunPreview: noop, onCourses: noop, onPublish: noop, onHelp: noop,
    onNewCourse: noop, onReset: noop, onRetrySave: noop, onImport: noop, onExport: noop,
  }),
  h(ScenePanel, {
    bundle, ui, onSelectMap: noop, onAddMap: noop, onDeleteMap: noop, onSelectLayer: noop,
    onLayerAction: noop, onSelectEvent: noop, onSetSpawn: noop,
  }),
  h(ModeToolbar, {
    tool: ui.tool, grid: ui.grid, snap: ui.snap, zoom: ui.zoom, canUndo: false, canRedo: false,
    onTool: noop, onGrid: noop, onSnap: noop, onZoom: noop, onUndo: noop, onRedo: noop,
  }),
  h(Inspector, inspectorProps),
  h(Inspector, {
    ...inspectorProps,
    ui: { ...ui, selection: { kind: "tile", id: "" }, selectedTile: { tilesetId: "placeholder", tileKey: "1" } },
  }),
  h(Inspector, { ...inspectorProps, ui: { ...ui, selection: { kind: "event", id: event?.id ?? "" } } }),
  h(AssetPanel, {
    bundle, media: null, indexError: null, query: "", packFilter: "", kindFilter: "all", selectedTile: null,
    onQuery: noop, onPack: noop, onKind: noop, onRetry: noop, onSelectAsset: noop,
    onSelectTileRef: noop, onSelectPlaceholder: noop, onImported: noop,
  }),
  h(Wizard, { packs: [], onCreate: noop, onCancel: noop }),
  h(PublishDialog, { bundle, onClose: noop, onIssues: noop, onPublished: noop }),
  h(PreviewOverlay, { bundle, images: {}, onClose: noop }),
  h(StatusBar, {
    cursor: { x: 0, y: 0 }, zoom: 100, blocked: false, summary: { errors: 0, warnings: 0, infos: 0 },
    issues: [], log: [], issuesOpen: false, collapsed: false, onToggleIssues: noop,
    onToggleCollapsed: noop, onIssue: noop,
  }),
];

describe("编辑器板块帮助入口", () => {
  it("每个板块渲染对应 Docusaurus 路径的新标签链接", () => {
    const html = panels.map(render).join("\n");
    for (const [anchor, path] of [
      ["editor", "/docs/guide/editor"],
      ["editor-new", "/docs/editor/new"],
      ["editor-map", "/docs/editor/map"],
      ["editor-tools", "/docs/editor/tools"],
      ["editor-collision", "/docs/editor/collision"],
      ["editor-events", "/docs/editor/events"],
      ["editor-assets", "/docs/editor/assets"],
      ["editor-save", "/docs/editor/save"],
      ["editor-publish", "/docs/editor/publish"],
      ["editor-preview", "/docs/editor/preview"],
    ] as const) {
      expect(html, anchor).toContain(`data-testid="help-${anchor}"`);
      expect(html, anchor).toContain(`href="${path}"`);
    }
  });

  it("帮助按钮可访问且不会在当前标签打开", () => {
    const html = render(h(SectionHelp, { anchor: "editor-map", section: "地图列表" }));
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain("打开使用文档：地图列表");
    expect(html).toContain('aria-hidden="true"');
  });
});
