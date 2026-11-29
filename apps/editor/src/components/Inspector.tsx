import { useEffect, useState, type DragEvent, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import { BLOCK_DESCRIPTORS, BLOCK_TYPES, CORE_BLOCK_TYPES } from "../model/event-blocks";
import { insertBlock, moveBlock, nextBlockId, removeBlock } from "../model/event-edit";
import { findLayer, updateLayer } from "../model/map-ops";
import { safeTiles } from "../model/normalize";
import type { FieldDescriptor } from "../model/event-blocks";
import type { Condition, EditorBundle, EditorMap, EventBlock, EventFile, ProjectJson, TileRef } from "../model/types";
import type { UiState } from "../state/workspace";
import { ScriptPreview } from "./ScriptPreview";
import { SectionHelp } from "./SectionHelp";

interface InspectorProps {
  bundle: EditorBundle;
  ui: UiState;
  map: EditorMap | undefined;
  event: EventFile | null;
  /** Incremented when a resize confirmation is cancelled, to roll draft fields back. */
  resizeCancelToken: number;
  onEvent: (event: EventFile, coords?: { x: number; y: number }) => void;
  onEventDelete: () => void;
  onMap: (map: EditorMap) => void;
  onLayer: (id: string, patch: Parameters<typeof updateLayer>[2]) => void;
  onTileCollision: (ref: TileRef, collision: boolean) => void;
  onObject: (patch: Record<string, unknown>) => void;
  onDeleteObject: (cell: { x: number; y: number }) => void;
  onProject: (patch: Partial<ProjectJson>) => void;
  onLog: (text: string) => void;
}

function recordOf(block: EventBlock): Record<string, unknown> {
  return block as unknown as Record<string, unknown>;
}

export function Inspector(props: InspectorProps) {
  const { tx } = useEditorI18n();
  const { bundle, ui, map, event } = props;
  if (!map) return <aside className="inspector"><p className="empty-state">{tx("cx.inspector.nothing")}</p></aside>;
  if (ui.selection.kind === "event" && event) return <EventInspector {...props} event={event} />;
  if (ui.selection.kind === "layer") {
    const layer = findLayer(map, ui.selection.id);
    if (layer) return (
      <aside className="inspector">
        <div className="section-heading"><h3>{tx("cx.inspector.layer")}</h3><SectionHelp anchor="editor-map" section={tx("cx.inspector.layer")} /></div>
        <label htmlFor="layer-name">{tx("cx.inspector.name")}</label>
        <input id="layer-name" className="field" value={layer.name} onChange={(input) => props.onLayer(layer.id, { name: input.target.value })} />
        <label htmlFor="layer-opacity">Opacity</label>
        <input id="layer-opacity" type="range" min={0} max={1} step={0.05} value={layer.opacity} onChange={(input) => props.onLayer(layer.id, { opacity: Number(input.target.value) })} />
        <p className="hint">{layer.kind === "collision" ? tx("cx.scene.collisionHint") : tx("cx.inspector.collisionNote")}</p>
      </aside>
    );
  }
  if (ui.selection.kind === "tile" && ui.selectedTile) {
    const tileset = bundle.tilesets[ui.selectedTile.tilesetId];
    const tile = safeTiles(tileset).find((item) => item.tileKey === ui.selectedTile?.tileKey);
    return (
      <aside className="inspector">
        <div className="section-heading"><h3>{tx("cx.inspector.tile")}</h3><SectionHelp anchor="editor-collision" section={tx("cx.inspector.tile")} /></div>
        <dl className="property-list">
          <dt>{tx("cx.asset.license")}</dt><dd>{ui.selectedTile.tilesetId}</dd>
          <dt>{tx("cx.inspector.name")}</dt><dd>{ui.selectedTile.tileKey}</dd>
        </dl>
        {tile && <label className="checkbox-row">
          <input type="checkbox" checked={tile.collision} onChange={(input) => props.onTileCollision(ui.selectedTile!, input.target.checked)} />
          {tx("cx.inspector.tileCollision")}
        </label>}
        <p className="hint">{tx("cx.inspector.collisionNote")}</p>
      </aside>
    );
  }
  return <MapInspector {...props} map={map} />;
}

function MapInspector({ map, bundle, ui, resizeCancelToken, onMap, onProject, onObject, onDeleteObject, onLog }: InspectorProps & { map: EditorMap }) {
  const { tx } = useEditorI18n();
  const [name, setName] = useState(map.name);
  const [width, setWidth] = useState(String(map.width));
  const [height, setHeight] = useState(String(map.height));
  useEffect(() => {
    setName(map.name); setWidth(String(map.width)); setHeight(String(map.height));
  }, [map.id, map.name, map.width, map.height, resizeCancelToken]);
  const object = map.objects.find((item) => item.id === ui.selection.id);

  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    try {
      onMap({ ...map, name, width: Number(width), height: Number(height) });
    } catch (error) {
      onLog(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <aside className="inspector">
      <div className="section-heading"><h3>{tx("cx.inspector.map")}</h3><SectionHelp anchor="editor-map" section={tx("cx.inspector.map")} /></div>
      <form onSubmit={submit}>
        <label htmlFor="map-name">{tx("cx.inspector.name")}</label>
        <input id="map-name" className="field" value={name} onChange={(input) => setName(input.target.value)} maxLength={80} />
        <div className="field-pair">
          <label htmlFor="map-width">{tx("cx.inspector.width")}<input id="map-width" className="field" type="number" min={1} max={200} value={width} onChange={(input) => setWidth(input.target.value)} /></label>
          <label htmlFor="map-height">{tx("cx.inspector.height")}<input id="map-height" className="field" type="number" min={1} max={200} value={height} onChange={(input) => setHeight(input.target.value)} /></label>
        </div>
        <button type="submit" className="button button-outline button-small">{tx("cx.inspector.apply")}</button>
      </form>
      <label htmlFor="project-title">{tx("cx.wizard.titleField")}</label>
      <input id="project-title" className="field" value={bundle.project.title} onChange={(input) => onProject({ title: input.target.value })} />
      <label htmlFor="spawn-direction">{tx("cx.panel.spawn")} · {tx("cx.inspector.trigger")}</label>
      <select id="spawn-direction" className="field" value={bundle.project.start.spawnDirection} onChange={(input) => onProject({ start: { ...bundle.project.start, spawnDirection: input.target.value as ProjectJson["start"]["spawnDirection"] } })}>
        {["up", "down", "left", "right"].map((direction) => <option key={direction} value={direction}>{direction}</option>)}
      </select>
      {object && <section className="object-fields">
        <h3>{tx("cx.inspector.object")}</h3>
        <label htmlFor="object-id">id</label>
        <input id="object-id" className="field" value={object.id} disabled />
        <label htmlFor="object-kind">kind</label>
        <select id="object-kind" className="field" value={object.kind} onChange={(input) => {
          const kind = input.target.value as "point" | "zone";
          onObject({ kind, ...(kind === "zone" ? { width: object.width ?? 1, height: object.height ?? 1 } : {}) });
        }}>
          <option value="point">point</option><option value="zone">zone</option>
        </select>
        {object.kind === "zone" && <div className="field-pair">
          <label htmlFor="zone-width">W<input id="zone-width" className="field" type="number" min={1} value={object.width ?? 1} onChange={(input) => onObject({ width: Number(input.target.value) })} /></label>
          <label htmlFor="zone-height">H<input id="zone-height" className="field" type="number" min={1} value={object.height ?? 1} onChange={(input) => onObject({ height: Number(input.target.value) })} /></label>
        </div>}
        <button type="button" className="button button-danger button-small" onClick={() => onDeleteObject({ x: object.x, y: object.y })}><Trash2 size={14} aria-hidden="true" />{tx("editor.actions.deleteEvent")}</button>
      </section>}
      <p className="hint">{tx("cx.inspector.nothing")}</p>
    </aside>
  );
}

function EventInspector({ event, map, bundle, ui, onEvent, onEventDelete, onLog }: InspectorProps & { event: EventFile }) {
  const { tx } = useEditorI18n();
  const [id, setId] = useState(event.id);
  const [name, setName] = useState(event.name);
  const [x, setX] = useState(String(map?.objects.find((item) => item.eventId === event.id)?.x ?? 0));
  const [y, setY] = useState(String(map?.objects.find((item) => item.eventId === event.id)?.y ?? 0));
  useEffect(() => {
    setId(event.id);
    setName(event.name);
    const object = map?.objects.find((item) => item.eventId === event.id);
    setX(String(object?.x ?? 0));
    setY(String(object?.y ?? 0));
  }, [event.id, event.name, map?.id, map?.objects]);

  const object = map?.objects.find((item) => item.eventId === event.id);

  function saveBasics(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const nextId = id.trim();
    // One callback keeps the rename and the object's coordinates in a single undo step.
    onEvent({ ...event, id: nextId, name, trigger: event.trigger, mode: event.mode }, object ? { x: Number(x), y: Number(y) } : undefined);
  }

  function setBlocks(blocks: EventBlock[]) { onEvent({ ...event, blocks }); }

  function addBlock(type: EventBlock["type"], parentId: string | null) {
    setBlocks(insertBlock(event.blocks, parentId, type, nextBlockId(event)));
  }

  return (
    <aside className="inspector">
      <form onSubmit={saveBasics}>
        <div className="section-heading"><h3>{tx("cx.inspector.event")}</h3><span className="event-id">{event.id}</span><SectionHelp anchor="editor-events" section={tx("cx.inspector.event")} /></div>
        <label htmlFor="event-id">id</label>
        <input id="event-id" className="field" value={id} onChange={(input) => setId(input.target.value)} maxLength={64} required />
        <label htmlFor="event-name">{tx("cx.inspector.name")}</label>
        <input id="event-name" className="field" value={name} onChange={(input) => setName(input.target.value)} maxLength={80} required />
        <div className="field-pair">
          <label htmlFor="event-x">X<input id="event-x" className="field" type="number" min={0} max={(map?.width ?? 1) - 1} value={x} onChange={(input) => setX(input.target.value)} /></label>
          <label htmlFor="event-y">Y<input id="event-y" className="field" type="number" min={0} max={(map?.height ?? 1) - 1} value={y} onChange={(input) => setY(input.target.value)} /></label>
        </div>
        <label htmlFor="event-trigger">{tx("cx.inspector.trigger")}</label>
        <select id="event-trigger" className="field" value={event.trigger.on} onChange={(input) => {
          const on = input.target.value as EventFile["trigger"]["on"];
          onEvent({ ...event, trigger: on === "action" ? { on } : { on, once: false } });
        }}>
          {(["action", "touch", "enterZone", "autorun"] as const).map((trigger) => <option key={trigger} value={trigger}>{tx(`cx.inspector.trigger.${trigger}` as "cx.inspector.trigger.action")}</option>)}
        </select>
        <label htmlFor="event-mode">{tx("cx.inspector.mode")}</label>
        <select id="event-mode" className="field" value={event.mode} onChange={(input) => onEvent({ ...event, mode: input.target.value as EventFile["mode"] })}>
          <option value="shared">shared</option><option value="scenario">scenario</option>
        </select>
        <div className="inspector-actions">
          <button type="submit" className="button button-primary button-small" data-testid="save-event">{tx("editor.actions.saveEvent")}</button>
          <button type="button" className="button button-danger button-small" onClick={onEventDelete}><Trash2 size={14} aria-hidden="true" />{tx("editor.actions.deleteEvent")}</button>
        </div>
      </form>
      <section className="block-editor">
        <div className="section-heading"><h3>{tx("cx.inspector.blocks")}</h3><span className="count-badge">{event.blocks.length}</span></div>
        <p className="hint">{tx("cx.inspector.blockHint")}</p>
        <BlockList
          blocks={event.blocks}
          event={event}
          bundle={bundle}
          ui={ui}
          onEvent={onEvent}
          onLog={onLog}
          onAdd={(type, parentId) => addBlock(type, parentId)}
          onRemove={(blockId) => setBlocks(removeBlock(event.blocks, blockId))}
          onMove={(blockId, delta) => setBlocks(moveBlock(event.blocks, blockId, delta))}
          onChange={(blockId, next) => setBlocks(event.blocks.map((block) => block.id === blockId ? next : block))}
        />
        <BlockPicker label={tx("cx.inspector.addBlock")} onPick={(type) => addBlock(type, null)} />
      </section>
      <ScriptPreview event={event} />
    </aside>
  );
}

interface BlockListProps {
  blocks: EventBlock[];
  event: EventFile;
  bundle: EditorBundle;
  ui: UiState;
  onEvent: (event: EventFile) => void;
  onLog: (text: string) => void;
  onAdd: (type: EventBlock["type"], parentId: string | null) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onChange: (id: string, block: EventBlock) => void;
}

function BlockList(props: BlockListProps) {
  const { tx } = useEditorI18n();
  return (
    <ol className="block-list">
      {props.blocks.map((block, index) => {
        const descriptor = BLOCK_DESCRIPTORS[block.type];
        return (
          <li key={block.id} className={`block-card ${CORE_BLOCK_TYPES.includes(block.type) ? "" : "is-full"}`} data-block-id={block.id}>
            <div className="block-heading">
              <span className="block-title">{descriptor?.label ?? block.type}</span>
              <span className="block-id">{block.id}</span>
              <button type="button" className="icon-button" onClick={() => props.onMove(block.id, -1)} disabled={index === 0} aria-label={tx("cx.inspector.moveBlockUp")}><ArrowUp size={12} /></button>
              <button type="button" className="icon-button" onClick={() => props.onMove(block.id, 1)} disabled={index === props.blocks.length - 1} aria-label={tx("cx.inspector.moveBlockDown")}><ArrowDown size={12} /></button>
              <button type="button" className="icon-button" onClick={() => props.onRemove(block.id)} aria-label={tx("cx.inspector.deleteBlock")}><Trash2 size={12} /></button>
            </div>
            <p className="hint">{descriptor?.hint}</p>
            {descriptor?.fields.map((field) => (
              <BlockField
                key={field.name}
                field={field}
                value={recordOf(block)[field.name]}
                block={block}
                event={props.event}
                bundle={props.bundle}
                ui={props.ui}
                onEvent={props.onEvent}
                onLog={props.onLog}
                onChange={(value) => props.onChange(block.id, { ...block, [field.name]: value } as EventBlock)}
                onAddChild={(type) => props.onAdd(type, block.id)}
                onRemoveBlock={props.onRemove}
              />
            ))}
          </li>
        );
      })}
    </ol>
  );
}

function BlockPicker({ label, onPick }: { label: string; onPick: (type: EventBlock["type"]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="block-picker">
      <button type="button" className="button button-outline button-small" onClick={() => setOpen((current) => !current)} aria-expanded={open}>{label}</button>
      {open && <div className="block-options" role="group" aria-label={label}>
        {BLOCK_TYPES.map((type) => <button type="button" key={type} onClick={() => { onPick(type); setOpen(false); }} className={CORE_BLOCK_TYPES.includes(type) ? "is-core" : ""}>{BLOCK_DESCRIPTORS[type].label}<small>{type}</small></button>)}
      </div>}
    </div>
  );
}

interface BlockFieldProps {
  field: FieldDescriptor;
  value: unknown;
  block: EventBlock;
  event: EventFile;
  bundle: EditorBundle;
  ui: UiState;
  onEvent: (event: EventFile) => void;
  onLog: (text: string) => void;
  onChange: (value: unknown) => void;
  onAddChild: (type: EventBlock["type"]) => void;
  onRemoveBlock: (id: string) => void;
}

function BlockField(props: BlockFieldProps) {
  const { tx } = useEditorI18n();
  const { field, value, onChange } = props;
  const id = `${props.block.id}-${field.name}`;
  if (field.kind === "blocks") {
    const blocks = Array.isArray(value) ? value as EventBlock[] : [];
    return (
      <fieldset className="nested-blocks">
        <legend>{tx("cx.inspector.field.blocks")} · {field.name}</legend>
        <BlockList
          blocks={blocks}
          event={props.event}
          bundle={props.bundle}
          ui={props.ui}
          onEvent={props.onEvent}
          onLog={props.onLog}
          onAdd={props.onAddChild}
          onRemove={(blockId) => onChange(removeBlock(blocks, blockId))}
          onMove={(blockId, delta) => onChange(moveBlock(blocks, blockId, delta))}
          onChange={(blockId, next) => onChange(blocks.map((block) => block.id === blockId ? next : block))}
        />
        <BlockPicker label={tx("cx.inspector.addChild")} onPick={props.onAddChild} />
      </fieldset>
    );
  }
  if (field.kind === "condition") {
    return <ConditionField value={value as Condition | undefined} onChange={onChange} />;
  }
  if (field.kind === "options") {
    const options = Array.isArray(value) ? value as Array<{ id: string; text: string; then: EventBlock[] }> : [];
    return (
      <fieldset className="choice-options">
        <legend>{tx("cx.inspector.field.options")}</legend>
        {options.map((option, index) => (
          <div className="choice-option" key={option.id}>
            <label htmlFor={`${id}-${index}`}>{tx("cx.inspector.name")}</label>
            <input id={`${id}-${index}`} className="field" value={option.text} onChange={(input) => onChange(options.map((item, at) => at === index ? { ...item, text: input.target.value } : item))} />
            <button type="button" className="button button-ghost button-small" onClick={() => onChange(options.filter((_, at) => at !== index))}>{tx("cx.inspector.deleteOption")}</button>
            <BlockList
              blocks={option.then ?? []}
              event={props.event}
              bundle={props.bundle}
              ui={props.ui}
              onEvent={props.onEvent}
              onLog={props.onLog}
              onAdd={(type) => {
                const block = insertBlock([], null, type, `${props.block.id}-opt${index}-${Date.now().toString(36)}`)[0];
                onChange(options.map((item, at) => at === index ? { ...item, then: [...(item.then ?? []), block] } : item));
              }}
              onRemove={(blockId) => onChange(options.map((item, at) => at === index ? { ...item, then: removeBlock(item.then ?? [], blockId) } : item))}
              onMove={(blockId, delta) => onChange(options.map((item, at) => at === index ? { ...item, then: moveBlock(item.then ?? [], blockId, delta) } : item))}
              onChange={(blockId, next) => onChange(options.map((item, at) => at === index ? { ...item, then: (item.then ?? []).map((block) => block.id === blockId ? next : block) } : item))}
            />
          </div>
        ))}
        <button type="button" className="button button-outline button-small" onClick={() => onChange([...options, { id: `opt-${Date.now().toString(36)}`, text: "", then: [] }])}>{tx("cx.inspector.addOption")}</button>
      </fieldset>
    );
  }
  if (field.kind === "route") {
    const route = Array.isArray(value) ? value as Array<{ dir: string; steps: number }> : [];
    return (
      <fieldset>
        <legend>{tx("cx.inspector.field.route")}</legend>
        {route.map((step, index) => (
          <div className="field-pair" key={index}>
            <select className="field" value={step.dir} onChange={(input) => onChange(route.map((item, at) => at === index ? { ...item, dir: input.target.value } : item))}>
              {["up", "down", "left", "right"].map((direction) => <option key={direction}>{direction}</option>)}
            </select>
            <input className="field" type="number" min={1} value={step.steps} onChange={(input) => onChange(route.map((item, at) => at === index ? { ...item, steps: Number(input.target.value) } : item))} />
            <button type="button" className="icon-button" onClick={() => onChange(route.filter((_, at) => at !== index))} aria-label={tx("cx.inspector.deleteOption")}><Trash2 size={12} /></button>
          </div>
        ))}
        <button type="button" className="button button-outline button-small" onClick={() => onChange([...route, { dir: "down", steps: 1 }])}><Plus size={12} />{tx("cx.inspector.addChild")}</button>
      </fieldset>
    );
  }
  if (field.kind === "spawn" || field.kind === "point") {
    const point = (value ?? { x: 0, y: 0 }) as { x?: number; y?: number; entrance?: string };
    return (
      <fieldset>
        <legend>{tx(field.kind === "spawn" ? "cx.inspector.field.spawn" : "cx.inspector.field.point")}</legend>
        {field.kind === "spawn" && <label>{tx("cx.inspector.name")} (entrance)<input className="field" value={point.entrance ?? ""} onChange={(input) => onChange(input.target.value ? { entrance: input.target.value } : { x: point.x ?? 0, y: point.y ?? 0 })} /></label>}
        {point.entrance === undefined && <div className="field-pair">
          <label htmlFor={`${id}-x`}>X<input id={`${id}-x`} className="field" type="number" value={point.x ?? 0} onChange={(input) => onChange({ ...point, x: Number(input.target.value) })} /></label>
          <label htmlFor={`${id}-y`}>Y<input id={`${id}-y`} className="field" type="number" value={point.y ?? 0} onChange={(input) => onChange({ ...point, y: Number(input.target.value) })} /></label>
        </div>}
      </fieldset>
    );
  }
  if (field.kind === "primitive") {
    const kind = value === null ? "null" : typeof value;
    return (
      <div className="primitive-field">
        <label htmlFor={id}>{field.name}</label>
        <select id={id} className="field" value={kind} onChange={(input) => {
          const next = input.target.value;
          onChange(next === "null" ? null : next === "boolean" ? false : next === "number" ? 0 : "");
        }}>
          {["string", "number", "boolean", "null"].map((item) => <option key={item}>{item}</option>)}
        </select>
        {kind !== "null" && <input className="field" type={kind === "number" ? "number" : "text"} value={String(value ?? "")} onChange={(input) => onChange(kind === "number" ? Number(input.target.value) : kind === "boolean" ? input.target.value === "true" : input.target.value)} />}
        {kind === "boolean" && <select className="field" value={String(value)} onChange={(input) => onChange(input.target.value === "true")}><option value="false">false</option><option value="true">true</option></select>}
      </div>
    );
  }
  if (field.kind === "media") {
    return (
      <div className="media-field" onDragOver={(event) => event.preventDefault()} onDrop={(event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        const mediaId = event.dataTransfer.getData("application/x-codequest-asset");
        if (mediaId) { onChange(mediaId); props.onLog(`${field.name} ← ${mediaId}`); }
      }}>
        <label htmlFor={id}>{field.name}</label>
        <input id={id} className="field" value={String(value ?? "")} placeholder="media-id" onChange={(input) => onChange(input.target.value || undefined)} />
      </div>
    );
  }
  if (field.kind === "boolean") return (
    <label className="checkbox-row" htmlFor={id}><input id={id} type="checkbox" checked={Boolean(value)} onChange={(input) => onChange(input.target.checked)} />{field.name}</label>
  );
  if (field.kind === "select") return (
    <>
      <label htmlFor={id}>{field.name}</label>
      <select id={id} className="field" value={String(value ?? "")} onChange={(input) => onChange(input.target.value)}>
        {field.enum?.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </>
  );
  if (field.kind === "number") return (
    <>
      <label htmlFor={id}>{field.name}</label>
      <input id={id} className="field" type="number" value={Number(value ?? 0)} onChange={(input) => onChange(Number(input.target.value))} />
    </>
  );
  return (
    <>
      <label htmlFor={id}>{field.name}</label>
      <input id={id} className="field" value={String(value ?? "")} onChange={(input) => onChange(field.kind === "id" ? input.target.value.trim() : input.target.value)} />
    </>
  );
}

function ConditionField({ value, onChange }: { value: Condition | undefined; onChange: (value: Condition) => void }) {
  const { tx } = useEditorI18n();
  const condition: Condition = value ?? { kind: "var", key: "flag", op: "eq", value: 1 };
  const kinds = ["var", "hasItem", "questIs", "all", "any", "not"] as const;
  return (
    <fieldset className="condition-field">
      <legend>{tx("cx.inspector.field.cond")}</legend>
      <label>kind</label>
      <select className="field" value={condition.kind} onChange={(input) => {
        const kind = input.target.value as Condition["kind"];
        onChange(kind === "var" ? { kind, key: "flag", op: "eq", value: 1 }
          : kind === "hasItem" ? { kind, itemId: "item-1" }
            : kind === "questIs" ? { kind, questId: "quest-first", step: 0 }
              : kind === "not" ? { kind, condition: { kind: "var", key: "flag", op: "eq", value: 1 } }
                : { kind, conditions: [] });
      }}>
        {kinds.map((kind) => <option key={kind}>{kind}</option>)}
      </select>
      {condition.kind === "var" && <>
        <label>{tx("cx.inspector.condition.key")}</label>
        <input className="field" value={condition.key} onChange={(input) => onChange({ ...condition, key: input.target.value })} />
        <label>{tx("cx.inspector.condition.op")}</label>
        <select className="field" value={condition.op} onChange={(input) => onChange({ ...condition, op: input.target.value as "eq" })}>
          {["eq", "ne", "gt", "gte", "lt", "lte"].map((op) => <option key={op}>{op}</option>)}
        </select>
        <label>{tx("cx.inspector.condition.value")}</label>
        <input className="field" value={String(condition.value)} onChange={(input) => onChange({ ...condition, value: input.target.value })} />
      </>}
      {condition.kind === "hasItem" && <>
        <label>{tx("cx.inspector.condition.itemId")}</label>
        <input className="field" value={condition.itemId} onChange={(input) => onChange({ ...condition, itemId: input.target.value })} />
      </>}
      {condition.kind === "questIs" && <>
        <label>{tx("cx.inspector.condition.questId")}</label>
        <input className="field" value={condition.questId} onChange={(input) => onChange({ ...condition, questId: input.target.value })} />
        <label>{tx("cx.inspector.condition.step")}</label>
        <input className="field" type="number" value={condition.step} onChange={(input) => onChange({ ...condition, step: Number(input.target.value) })} />
      </>}
      {(condition.kind === "all" || condition.kind === "any") && <>
        {condition.conditions.map((child, index) => <ConditionField key={index} value={child} onChange={(next) => onChange({ ...condition, conditions: condition.conditions.map((item, at) => at === index ? next : item) })} />)}
        <button type="button" className="button button-outline button-small" onClick={() => onChange({ ...condition, conditions: [...condition.conditions, { kind: "var", key: "flag", op: "eq", value: 1 }] })}><Plus size={12} />{tx("cx.inspector.addChild")}</button>
      </>}
      {condition.kind === "not" && <ConditionField value={condition.condition} onChange={(next) => onChange({ ...condition, condition: next })} />}
    </fieldset>
  );
}
