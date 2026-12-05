import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("自由模式进入遮罩等待编辑器就绪", () => {
  const free = read("apps/web/src/components/FreeMode.tsx");
  const editor = read("apps/web/src/components/CodeEditor.tsx");

  it("草稿与 Monaco 实例都就绪后才通知移除遮罩", () => {
    expect(free).toContain("draftSettled");
    expect(free).toContain("editorMounted");
    expect(free).toContain("if (!draftSettled || !editorMounted) return;");
    expect(free).toContain("onReady={() => setEditorMounted(true)}");
    // 草稿加载结束不再直接放行遮罩，避免 Monaco 仍在下载时露出不可编辑的代码区。
    expect(free).not.toContain("if (alive) onContentReadyRef.current?.();");
  });

  it("Monaco 创建实例后主动上报可编辑", () => {
    expect(editor).toContain("onReady?: () => void");
    expect(editor).toContain("readyRef.current?.()");
    expect(editor.indexOf("editor.current = instance;")).toBeLessThan(editor.indexOf("readyRef.current?.()"));
  });

  it("运行时 wasm 下载独立于遮罩进度，不会被就绪判定阻塞", () => {
    const readyEffect = free.match(/useEffect\(\(\) => \{\s*if \(!draftSettled[\s\S]*?\}, \[draftSettled, editorMounted\]\);/)?.[0] ?? "";
    expect(readyEffect).toContain("onContentReadyRef.current?.()");
    expect(readyEffect).not.toContain("runtime");
    expect(free).toContain("prepareRuntime");
    expect(free).toContain("}, [lang]);");
  });
});
