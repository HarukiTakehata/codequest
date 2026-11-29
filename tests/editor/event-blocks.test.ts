import { describe, expect, it } from "vitest";
import {
  BLOCK_TYPES, CORE_BLOCK_TYPES, allBlocks, createBlock, parseEventFile, scriptPreview,
  serializeEventFile, validateEventFile,
} from "../../apps/editor/src/model/event-blocks";
import type { EventBlock, EventFile } from "../../apps/editor/src/model/types";

type BlockOf<T extends EventBlock["type"]> = Extract<EventBlock, { type: T }>;
function typed<T extends EventBlock["type"]>(type: T, id: string): BlockOf<T> {
  return createBlock(type, id) as BlockOf<T>;
}

function event(blocks: EventBlock[], name = "测试事件"): EventFile {
  return { schemaVersion: 1, id: "event-test", name, trigger: { on: "action" }, mode: "shared", blocks };
}

describe("editor event blocks", () => {
  it("recognises and validates all 20 block types with editable defaults", () => {
    expect(BLOCK_TYPES).toHaveLength(20);
    expect(CORE_BLOCK_TYPES).toHaveLength(14);
    for (const type of CORE_BLOCK_TYPES) expect(BLOCK_TYPES).toContain(type);
    const blocks = BLOCK_TYPES.map((type) => createBlock(type, `block-${type}`));
    expect(validateEventFile(event(blocks))).toEqual([]);
    expect(allBlocks(event(blocks)).map((block) => block.type)).toEqual(BLOCK_TYPES);
  });

  it("round-trips block trees through strict serialization and parsing", () => {
    const original = event([
      createBlock("dialog", "dialog-1"),
      { ...typed("choice", "choice-1"), prompt: "要继续吗？", options: [{ id: "yes", text: "继续", then: [createBlock("dialog", "nested-dialog")] }] },
      { ...typed("branch", "branch-1"), then: [createBlock("wait", "nested-wait")], else: [] },
      { ...typed("token", "token-1"), onSuccess: [createBlock("complete", "nested-complete")] },
    ]);
    const text = serializeEventFile(original);
    expect(parseEventFile(text)).toEqual(original);
    expect(() => parseEventFile("{not json")).toThrow();
    expect(allBlocks(original).map((block) => block.id)).toEqual([
      "dialog-1", "choice-1", "nested-dialog", "branch-1", "nested-wait", "token-1", "nested-complete",
    ]);
  });

  it("renders a readable script preview in both languages", () => {
    const current = event([
      { ...typed("dialog", "dialog-1"), speaker: "向导", text: "你好，旅行者。" },
      { ...typed("choice", "choice-1"), prompt: "选择", options: [{ id: "yes", text: "继续", then: [] }] },
      createBlock("token", "token-1"),
    ]);
    const zh = scriptPreview(current, "zh").map((line) => line.text).join("\n");
    const en = scriptPreview(current, "en").map((line) => line.text).join("\n");
    expect(zh).toContain("你好，旅行者。");
    expect(zh).toContain("→ 继续");
    expect(zh).toContain("令牌校验");
    expect(en).toContain("Token");
    expect(en).toContain("→ 继续");
    expect(en).toContain("Trigger");
  });

  it("reports malformed fields, duplicate ids and plaintext answers", () => {
    const invalidId = event([{ ...typed("dialog", "Bad Id!"), text: "" }]);
    expect(validateEventFile(invalidId).join(" ")).toMatch(/invalid block id|text is required/);
    expect(() => serializeEventFile(invalidId)).toThrow();
    expect(validateEventFile(event([
      createBlock("dialog", "same-id"), createBlock("wait", "same-id"),
    ])).join(" ")).toMatch(/duplicate block id/);
    expect(validateEventFile(event([createBlock("unknown" as never, "x")])).join(" ")).toMatch(/unknown block type/);
    expect(validateEventFile(event([{ ...typed("token", "token-1"), token: "secret-answer" } as never])).join(" ")).toMatch(/plaintext answers/);
    expect(validateEventFile(event([{ ...typed("quest", "quest-1"), op: "teleport" } as never])).join(" ")).toMatch(/unsupported value/);
    expect(validateEventFile({ ...event([]), trigger: { on: "unknown" } })).toContain("invalid trigger");
  });
});
