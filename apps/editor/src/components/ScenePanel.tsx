import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, MapPin, Plus, Trash2, Unlock } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import { getEvents } from "../model/project";
import type { EditorBundle } from "../model/types";
import type { UiState } from "../state/workspace";
import { SectionHelp } from "./SectionHelp";

interface ScenePanelProps {
  bundle: EditorBundle;
  ui: UiState;
  onSelectMap: (id: string) => void;
  onAddMap: () => void;
  onDeleteMap: (id: string) => void;
  onSelectLayer: (id: string) => void;
  onLayerAction: (action: "add" | "remove" | "up" | "down" | "visible" | "lock", id: string) => void;
  onSelectEvent: (id: string) => void;
  onSetSpawn: (x: number, y: number) => void;
}

export function ScenePanel({ bundle, ui, onSelectMap, onAddMap, onDeleteMap, onSelectLayer, onLayerAction, onSelectEvent, onSetSpawn }: ScenePanelProps) {
  const { tx } = useEditorI18n();
  const map = bundle.maps[ui.activeMapId] ?? Object.values(bundle.maps)[0];
  const events = map ? getEvents(bundle).filter((event) => map.objects.some((object) => object.eventId === event.id)) : [];
  const spawn = bundle.project.start.spawn;

  return (
    <div className="scene-panel">
      <section className="panel-section">
        <div className="section-heading">
          <h3>{tx("cx.panel.maps")}</h3>
          <button type="button" className="icon-button" onClick={onAddMap} aria-label={tx("cx.scene.addMap")} title={tx("cx.scene.addMap")} data-testid="add-map"><Plus size={15} /></button>
          <SectionHelp anchor="editor-map" section={tx("cx.panel.maps")} />
        </div>
        <ul className="tree-list" role="list">
          {bundle.project.maps.map((meta) => (
            <li key={meta.id}>
              <button
                type="button"
                className={`tree-item ${ui.activeMapId === meta.id ? "is-active" : ""}`}
                onClick={() => onSelectMap(meta.id)}
                aria-current={ui.activeMapId === meta.id}
                data-testid={`map-${meta.id}`}
              >
                <span className="tree-icon"><MapPin size={14} aria-hidden="true" /></span>
                <span className="tree-label">{meta.name}</span>
                <small>{meta.width}×{meta.height}</small>
              </button>
              {ui.activeMapId === meta.id && meta.id !== bundle.project.start.mapId && (
                <button type="button" className="icon-button" onClick={() => onDeleteMap(meta.id)} aria-label={tx("cx.scene.deleteMap")} title={tx("cx.scene.deleteMap")}><Trash2 size={13} /></button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {map && <section className="panel-section">
        <div className="section-heading">
          <h3>{tx("cx.panel.layers")}</h3>
          <button type="button" className="icon-button" onClick={() => onLayerAction("add", ui.activeLayerId)} aria-label={tx("cx.scene.addLayer")} title={tx("cx.scene.addLayer")}><Plus size={15} /></button>
          <SectionHelp anchor="editor-collision" section={tx("cx.panel.layers")} />
        </div>
        <div className="layer-quick" role="group" aria-label={tx("cx.panel.layers")}>
          <button type="button" className="chip" onClick={() => onSelectLayer("ground")} data-testid="layer-tiles">{tx("editor.layers.tiles")}</button>
          <button type="button" className="chip" onClick={() => onSelectLayer("collision")} data-testid="layer-collision">{tx("editor.layers.collision")}</button>
          <button type="button" className="chip" onClick={() => onLayerAction("add", "events")} data-testid="layer-events">{tx("editor.layers.events")}</button>
        </div>
        <ul className="tree-list" role="list">
          {map.layers.map((layer) => {
            const locked = ui.lockedLayerIds.includes(layer.id);
            return (
              <li key={layer.id} className={`layer-row ${ui.activeLayerId === layer.id ? "is-active" : ""}`}>
                <button type="button" className="tree-item" onClick={() => onSelectLayer(layer.id)} aria-current={ui.activeLayerId === layer.id} data-testid={`layer-${layer.id}`}>
                  <span className="tree-label">{layer.name}</span>
                  <small>{layer.kind === "collision" ? tx("editor.layers.collision") : tx("editor.layers.tiles")}</small>
                </button>
                <div className="layer-actions">
                  <button type="button" className="icon-button" onClick={() => onLayerAction("visible", layer.id)} aria-label={layer.visible ? tx("cx.scene.hidden") : tx("cx.scene.visible")} title={layer.visible ? tx("cx.scene.hidden") : tx("cx.scene.visible")}>{layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
                  <button type="button" className="icon-button" onClick={() => onLayerAction("lock", layer.id)} aria-label={locked ? tx("cx.scene.unlocked") : tx("cx.scene.locked")} title={locked ? tx("cx.scene.unlocked") : tx("cx.scene.locked")}>{locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
                  <button type="button" className="icon-button" onClick={() => onLayerAction("up", layer.id)} aria-label={tx("cx.scene.layerUp")}><ArrowUp size={13} /></button>
                  <button type="button" className="icon-button" onClick={() => onLayerAction("down", layer.id)} aria-label={tx("cx.scene.layerDown")}><ArrowDown size={13} /></button>
                  {layer.id !== "ground" && <button type="button" className="icon-button" onClick={() => onLayerAction("remove", layer.id)} aria-label={tx("cx.scene.removeLayer")}><Trash2 size={13} /></button>}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="hint">{tx("cx.scene.collisionHint")}</p>
      </section>}

      {map && <section className="panel-section">
        <div className="section-heading"><h3>{tx("cx.panel.events")}</h3><span className="count-badge">{events.length}</span></div>
        {events.length === 0 ? <p className="empty-state">{tx("cx.scene.emptyEvents")}</p> : (
          <ul className="tree-list" role="list">
            {events.map((event) => {
              const object = map.objects.find((item) => item.eventId === event.id);
              return (
                <li key={event.id}>
                  <button type="button" className={`tree-item ${ui.selection.kind === "event" && ui.selection.id === event.id ? "is-active" : ""}`} onClick={() => onSelectEvent(event.id)} data-testid={`event-tree-${event.id}`}>
                    <span className="tree-icon"><MapPin size={14} aria-hidden="true" /></span>
                    <span className="tree-label">{event.name}</span>
                    <small>{object ? `${object.x},${object.y}` : event.trigger.on}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>}

      {map && <section className="panel-section">
        <div className="section-heading"><h3>{tx("cx.panel.spawn")}</h3></div>
        <div className="field-pair">
          <label htmlFor="spawn-x">X<input id="spawn-x" className="field" type="number" min={0} max={map.width - 1} value={spawn.x} onChange={(event) => onSetSpawn(Number(event.target.value), spawn.y)} /></label>
          <label htmlFor="spawn-y">Y<input id="spawn-y" className="field" type="number" min={0} max={map.height - 1} value={spawn.y} onChange={(event) => onSetSpawn(spawn.x, Number(event.target.value))} /></label>
        </div>
      </section>}
    </div>
  );
}
