import { describe, expect, it } from "vitest";
import {
  TOOL_KEY_MAP, TOOL_META, toolLabel, toolName, toolShortcutLine, toolShortcutParts,
} from "../../apps/editor/src/components/toolMeta";

describe("editor tool metadata (single source)", () => {
  it("covers every tool with a unique shortcut and shared keyboard map", () => {
    expect(TOOL_META.map((meta) => meta.tool)).toEqual([
      "select", "brush", "eraser", "rectangle", "fill", "collision", "event", "zone",
    ]);
    expect(new Set(TOOL_META.map((meta) => meta.key)).size).toBe(TOOL_META.length);
    expect(TOOL_KEY_MAP.b).toBe("brush");
    expect(TOOL_KEY_MAP.n).toBe("event");
    expect(TOOL_KEY_MAP.v).toBe("select");
  });

  it("underlines the shortcut inside natural English names", () => {
    expect(toolShortcutParts(TOOL_META[1], "en")).toEqual({ prefix: "", key: "B", suffix: "rush" });
    expect(toolShortcutParts(TOOL_META[2], "en")).toEqual({ prefix: "", key: "E", suffix: "raser" });
    expect(toolShortcutParts(TOOL_META[3], "en")).toEqual({ prefix: "", key: "R", suffix: "ectangle" });
    expect(toolLabel(TOOL_META[1], "en")).toBe("Brush");
    expect(toolShortcutParts(TOOL_META[5], "en")).toEqual({ prefix: "", key: "C", suffix: "ollision" });
  });

  it("appends parenthesised shortcuts when the letter is not in the name", () => {
    expect(toolShortcutParts(TOOL_META[0], "en")).toEqual({ prefix: "Select (", key: "V", suffix: ")" });
    expect(toolShortcutParts(TOOL_META[6], "en")).toEqual({ prefix: "Event (", key: "N", suffix: ")" });
    expect(toolLabel(TOOL_META[6], "en")).toBe("Event (N)");
    expect(toolLabel(TOOL_META[7], "en")).toBe("Zone (Z)");
  });

  it("shows the name plus shortcut in Chinese too", () => {
    expect(toolName(TOOL_META[1], "zh")).toBe("画笔");
    expect(toolShortcutParts(TOOL_META[1], "zh")).toEqual({ prefix: "画笔 (", key: "B", suffix: ")" });
    expect(toolLabel(TOOL_META[1], "zh")).toBe("画笔 (B)");
  });

  it("reuses the same mapping for the help shortcut line", () => {
    const line = toolShortcutLine("en");
    expect(line).toContain("Brush (B)");
    expect(line).toContain("Event (N)");
    expect(line).toContain("Select (V)");
  });
});
