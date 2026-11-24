import { describe, expect, it } from "vitest";
import { en, zh } from "@codequest/i18n";
import { editorEn, editorZh } from "../../apps/editor/src/i18n/editorStrings";

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("editor i18n", () => {
  it("keeps en/zh editor dictionaries in parity", () => {
    expect(Object.keys(editorEn).sort()).toEqual(Object.keys(editorZh).sort());
    for (const key of Object.keys(editorEn) as Array<keyof typeof editorEn>) {
      expect(editorZh[key].trim()).not.toBe("");
      expect(placeholders(editorEn[key])).toEqual(placeholders(editorZh[key]));
    }
  });

  it("reuses the shared editor.* keys from the i18n package", () => {
    const shared = [
      "editor.app.title", "editor.skipToContent", "editor.actions.close",
      "editor.actions.import", "editor.actions.export", "editor.error.fileTooLarge",
    ] as const;
    for (const key of shared) {
      expect(en[key]).toBeTypeOf("string");
      expect(zh[key]).toBeTypeOf("string");
    }
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });
});
