import { describe, expect, it } from "vitest";
import {
  applyPatches, commitHistory, emptyHistory, invertPatches, pathOf, readAtPath, redo, removeKeyPatch,
  replacePatch, resolveParent, undo,
} from "../../apps/editor/src/model/history";
import { paintCells } from "../../apps/editor/src/model/map-ops";
import { createStarterBundle, getEvents, putEvent } from "../../apps/editor/src/model/project";
import { createInitialState, workspaceReducer } from "../../apps/editor/src/state/workspace";
import { PLACEHOLDER_TILESET_ID, type Patch } from "../../apps/editor/src/model/types";

describe("editor history", () => {
  it("applies replace/insert/remove patches and their inverse", () => {
    const root = { list: ["a", "b"], file: { name: "old" } };
    const patches = [
      replacePatch(root, pathOf("file", "name"), "new"),
      { op: "insert" as const, path: pathOf("list", 1), after: "x" },
      { op: "remove" as const, path: pathOf("list", 2), before: "b" },
    ];
    const next = applyPatches(root, patches);
    expect(next.list).toEqual(["a", "x"]);
    expect(readAtPath(next, pathOf("file", "name"))).toBe("new");
    expect(root.list).toEqual(["a", "b"]);
    expect(applyPatches(next, invertPatches(patches))).toEqual(root);
  });

  it("encodes file paths with slashes as a single path segment", () => {
    const root = { files: { "events/npc-1.json": "{}" } };
    const path = pathOf("files", "events/npc-1.json");
    expect(path).toBe("/files/events%2Fnpc-1.json");
    expect(readAtPath(root, path)).toBe("{}");
  });

  it("merges consecutive brush cells into one undo step", () => {
    let history = emptyHistory();
    let bundle = createStarterBundle();
    const original = bundle.maps[bundle.project.start.mapId];
    for (const x of [4, 5, 6]) {
      const current = bundle.maps[original.id];
      const painted = paintCells(current, "ground", [{ x, y: 3 }], { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "2" });
      const patches = [replacePatch(bundle, pathOf("maps", original.id), painted)];
      bundle = applyPatches(bundle, patches);
      history = commitHistory(history, "画笔", patches, "stroke:stroke-1");
    }
    expect(history.past).toHaveLength(1);
    expect(history.past[0].patches).toHaveLength(3);
    const undone = undo(history, bundle);
    expect(undone.root.maps[original.id]).toEqual(original);
    const redone = redo(undone.state, undone.root);
    expect(Object.values(redone.root.maps[original.id].layers[0].data).filter((cell) => cell && typeof cell === "object" && cell.tileKey === "2")).toHaveLength(3);
  });

  it("clears the redo stack when a new non-merged command arrives", () => {
    let history = commitHistory(emptyHistory(), "first", [replacePatch({ value: 1 }, "/value", 2)], "field:name");
    history = undo(history, { value: 2 }).state;
    expect(history.future).toHaveLength(1);
    history = commitHistory(history, "other", [replacePatch({ value: 1 }, "/value", 3)]);
    expect(history.future).toHaveLength(0);
    expect(history.past).toHaveLength(1);
    expect(history.past[0].label).toBe("other");
  });

  it("keeps the workspace reducer document and history in sync", () => {
    let state = createInitialState();
    const event = getEvents(state.document)[0];
    const changed = putEvent(state.document, { ...event, name: "改名后的向导" });
    state = workspaceReducer(state, {
      type: "command", label: "重命名事件",
      patches: [replacePatch(state.document, pathOf("files", `events/${event.id}.json`), JSON.stringify({ ...event, name: "改名后的向导" }))],
    });
    expect(state.history.past).toHaveLength(1);
    expect(state.dirty).toBe(true);
    expect(getEvents(state.document)[0].name).toBe("改名后的向导");
    expect(changed.files[`events/${event.id}.json`]).toContain("改名后的向导");
    state = workspaceReducer(state, { type: "undo" });
    expect(getEvents(state.document)[0].name).toBe(event.name);
    state = workspaceReducer(state, { type: "redo" });
    expect(getEvents(state.document)[0].name).toBe("改名后的向导");
    state = workspaceReducer(state, { type: "saved", fallback: false });
    expect(state.dirty).toBe(false);
    expect(state.saveState).toBe("saved");
  });

  it("deletes an object key at an encoded path and restores its value on undo", () => {
    const original = { files: { "events/event-1.json": { blocks: [] } } };
    const path = pathOf("files", "events/event-1.json");
    expect(resolveParent(original, path).key).toBe("events/event-1.json");
    const patch = removeKeyPatch(original, path);
    expect(patch).toMatchObject({ op: "removeKey", key: "events/event-1.json", before: { blocks: [] } });
    const deleted = applyPatches(original, [patch]);
    expect(deleted.files).toEqual({});
    expect(Object.prototype.hasOwnProperty.call(deleted.files, "events/event-1.json")).toBe(false);
    expect(original.files["events/event-1.json"]).toEqual({ blocks: [] });
    const restored = applyPatches(deleted, invertPatches([patch]));
    expect(restored).toEqual(original);
    expect(restored.files["events/event-1.json"]).not.toBe(original.files["events/event-1.json"]);
  });

  it("restores undefined and empty-object values at nested paths", () => {
    const root = {
      meta: { drafts: { "events/npc.json": undefined as unknown as string, empty: {} as Record<string, unknown> } },
    };
    const patches = [
      removeKeyPatch(root, pathOf("meta", "drafts", "events/npc.json")),
      removeKeyPatch(root, pathOf("meta", "drafts", "empty")),
    ];
    const deleted = applyPatches(root, patches);
    expect(Object.keys(deleted.meta.drafts)).toEqual([]);
    const restored = applyPatches(deleted, invertPatches(patches));
    expect(restored).toEqual(root);
    expect(Object.prototype.hasOwnProperty.call(restored.meta.drafts, "events/npc.json")).toBe(true);
    expect(restored.meta.drafts["events/npc.json"]).toBeUndefined();
    expect(restored.meta.drafts.empty).toEqual({});
    expect(invertPatches(invertPatches(patches))).toEqual(patches);
  });

  it("survives repeated undo/redo when key deletion is mixed with array remove", () => {
    const root = { files: { "events/npc.json": "body" }, queue: ["a", "b", "c"] };
    const patches: Patch[] = [
      removeKeyPatch(root, pathOf("files", "events/npc.json")),
      { op: "remove", path: pathOf("queue", 1), before: "b" },
    ];
    const applied = applyPatches(root, patches);
    expect(applied.files).toEqual({});
    expect(applied.queue).toEqual(["a", "c"]);
    let history = commitHistory(emptyHistory(), "mixed", patches);
    let current = applied;
    for (let round = 0; round < 3; round += 1) {
      const undone = undo(history, current);
      expect(undone.root).toEqual(root);
      history = undone.state;
      current = undone.root;
      const redone = redo(history, current);
      expect(redone.root).toEqual(applied);
      history = redone.state;
      current = redone.root;
    }
    expect(() => applyPatches(root, [{ op: "removeKey", path: pathOf("queue", 0), before: "a" }]))
      .toThrow(/removeKey requires an object/);
  });

  it("removes a newly created key on undo instead of leaving undefined behind", () => {
    const root = { files: {} as Record<string, string> };
    const path = pathOf("files", "events/new.json");
    const patch = replacePatch(root, path, "{}");
    expect(patch.op).toBe("restoreKey");
    const created = applyPatches(root, [patch]);
    expect(created.files["events/new.json"]).toBe("{}");
    const undone = applyPatches(created, invertPatches([patch]));
    expect(Object.prototype.hasOwnProperty.call(undone.files, "events/new.json")).toBe(false);
    const redone = applyPatches(undone, [patch]);
    expect(redone.files["events/new.json"]).toBe("{}");
  });

  it("keeps the original event file across rename/undo/redo in the workspace", () => {
    let state = createInitialState();
    const event = getEvents(state.document)[0];
    const oldPath = `events/${event.id}.json`;
    const newPath = "events/event-renamed.json";
    const renamed = { ...event, id: "event-renamed", name: "改名后的向导" };
    const patches = [
      removeKeyPatch(state.document, pathOf("files", oldPath)),
      replacePatch(state.document, pathOf("files", newPath), JSON.stringify(renamed, null, 2)),
    ];
    state = workspaceReducer(state, { type: "command", label: "重命名事件", patches });
    expect(state.document.files[oldPath]).toBeUndefined();
    expect(JSON.parse(state.document.files[newPath])).toEqual(renamed);
    state = workspaceReducer(state, { type: "undo" });
    expect(state.document.files[oldPath]).toBe(JSON.stringify(event, null, 2));
    expect(state.document.files[newPath]).toBeUndefined();
    state = workspaceReducer(state, { type: "redo" });
    expect(state.document.files[oldPath]).toBeUndefined();
    expect(JSON.parse(state.document.files[newPath])).toEqual(renamed);
  });
});
