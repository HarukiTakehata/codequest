import { Redo2, Undo2 } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import { TOOL_META, toolName, toolShortcutParts } from "./toolMeta";
import { SectionHelp } from "./SectionHelp";

interface ModeToolbarProps {
  tool: string;
  grid: boolean;
  snap: boolean;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  onTool: (tool: (typeof TOOL_META)[number]["tool"]) => void;
  onGrid: () => void;
  onSnap: () => void;
  onZoom: (zoom: number) => void;
  onUndo: () => void;
  onRedo: () => void;
}

export function ModeToolbar({ tool, grid, snap, zoom, canUndo, canRedo, onTool, onGrid, onSnap, onZoom, onUndo, onRedo }: ModeToolbarProps) {
  const { tx, locale } = useEditorI18n();
  return (
    <div className="mode-toolbar">
      <div className="toolbar-group" role="group" aria-label={tx("cx.inspector.blocks")}>
        {TOOL_META.map((meta) => {
          const Icon = meta.icon;
          const parts = toolShortcutParts(meta, locale);
          return (
            <button
              type="button"
              key={meta.tool}
              className={`tool-button ${tool === meta.tool ? "is-active" : ""}`}
              aria-pressed={tool === meta.tool}
              aria-label={`${toolName(meta, locale)} (${meta.key})`}
              aria-keyshortcuts={meta.key}
              onClick={() => onTool(meta.tool)}
              data-testid={`tool-${meta.tool}`}
            >
              <Icon size={14} aria-hidden="true" />
              <span className="tool-label">{parts.prefix}<u>{parts.key}</u>{parts.suffix}</span>
            </button>
          );
        })}
      </div>
      <div className="toolbar-group" role="group" aria-label={tx("cx.tool.grid")}>
        <button type="button" className={`chip ${grid ? "is-active" : ""}`} aria-pressed={grid} onClick={onGrid}>{tx("cx.tool.grid")}</button>
        <button type="button" className={`chip ${snap ? "is-active" : ""}`} aria-pressed={snap} onClick={onSnap}>{tx("cx.tool.snap")}</button>
        <label className="zoom-label" htmlFor="editor-zoom">{tx("cx.tool.zoom")}</label>
        <select id="editor-zoom" className="field field-compact" value={zoom} onChange={(input) => onZoom(Number(input.target.value))}>
          {[50, 75, 100, 125, 150, 200].map((value) => <option key={value} value={value}>{value}%</option>)}
        </select>
      </div>
      <div className="toolbar-group" role="group" aria-label={tx("cx.tool.undo")}>
        <button type="button" className="icon-button" onClick={onUndo} disabled={!canUndo} aria-label={tx("cx.tool.undo")} data-testid="undo"><Undo2 size={16} /></button>
        <button type="button" className="icon-button" onClick={onRedo} disabled={!canRedo} aria-label={tx("cx.tool.redo")} data-testid="redo"><Redo2 size={16} /></button>
        <SectionHelp anchor="editor-tools" section={tx("cx.help.modes")} />
      </div>
    </div>
  );
}
