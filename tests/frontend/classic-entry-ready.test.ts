import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("classic 课程进入遮罩等待页面完整", () => {
  const course = read("apps/web/src/components/ClassicCoursePage.tsx");

  it("目录与关卡详情 settle 且 Monaco 就绪后才放行", () => {
    expect(course).toContain("detailSettled");
    expect(course).toContain("editorMounted");
    expect(course).toContain("if (!detailSettled) return;");
    expect(course).toContain("if (needsEditor && !editorMounted) return;");
    expect(course).toContain("onReady={() => setEditorMounted(true)}");
    // 目录加载结束不再直接放行遮罩。
    expect(course).not.toContain("if (!loading) onContentReadyRef.current?.();");
  });

  it("遮罩不等待 wasm / 终端就绪，二者互不干扰", () => {
    const readyEffect = course.match(/useEffect\(\(\) => \{\n\s*if \(loading\) return;[\s\S]*?\}, \[loading, error, outline, detailSettled, detail, editorMounted\]\);/)?.[0] ?? "";
    expect(readyEffect).toContain("onContentReadyRef.current?.()");
    expect(readyEffect).toContain("const needsEditor = !outline.course.c2wMode && Boolean(detail?.challenge);");
    expect(readyEffect).not.toContain("runtime");
    expect(readyEffect).not.toContain("c2wReady");
    expect(readyEffect).not.toContain("detailLoading");
  });
});
