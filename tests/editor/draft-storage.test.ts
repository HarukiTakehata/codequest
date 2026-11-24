import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStarterClassic } from "../../apps/editor/src/classic/model";
import {
  CLASSIC_DRAFT_KEY, classicDraftIdFor, clearClassicDraft, listClassicDrafts, loadClassicDraft,
  loadClassicDraftById, saveClassicDraft,
} from "../../apps/editor/src/storage/classic-draft";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

describe("local classic course snapshots", () => {
  it("keeps every classic course while mirroring the active one to the legacy key", () => {
    const first = createStarterClassic({ id: "classic-a", title: "课程 A" });
    const second = createStarterClassic({ id: "classic-b", title: "课程 B" });
    const ui = { tab: "course" as const, levelId: null, dialogueId: null, nodeId: null };
    expect(saveClassicDraft(first, ui, classicDraftIdFor("classic-a"))).toBe(true);
    expect(saveClassicDraft(second, ui, classicDraftIdFor("classic-b"))).toBe(true);

    expect(JSON.parse(localStorage.getItem(CLASSIC_DRAFT_KEY) ?? "null").draftId).toBe("classic:classic-b");
    expect(loadClassicDraft()?.document.course.title).toBe("课程 B");
    expect(loadClassicDraftById("classic:classic-a")?.document.course.title).toBe("课程 A");
    expect(listClassicDrafts().map((draft) => draft.title).sort()).toEqual(["课程 A", "课程 B"]);

    clearClassicDraft("classic:classic-a");
    expect(listClassicDrafts().map((draft) => draft.title)).toEqual(["课程 B"]);
    expect(JSON.parse(localStorage.getItem(CLASSIC_DRAFT_KEY) ?? "null").draftId).toBe("classic:classic-b");

    clearClassicDraft("classic:classic-b");
    expect(listClassicDrafts()).toEqual([]);
    expect(localStorage.getItem(CLASSIC_DRAFT_KEY)).toBeNull();
  });
});
