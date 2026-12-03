import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{
  readFileSync(path: URL, encoding: string): string;
  existsSync(path: URL): boolean;
}>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("首屏体积：Monaco 懒加载与 RPGJS 残留清理", () => {
  it("classic 页面与自由模式只在进入代码区时动态加载 Monaco", () => {
    for (const page of ["ClassicCoursePage.tsx", "FreeMode.tsx"]) {
      const source = read(`apps/web/src/components/${page}`);
      expect(source, page).toContain('import { LazyCodeEditor } from "./LazyCodeEditor"');
      expect(source, page).not.toContain('import { CodeEditor } from "./CodeEditor"');
    }
    const lazyEditor = read("apps/web/src/components/LazyCodeEditor.tsx");
    expect(lazyEditor).toContain("lazy(");
    expect(lazyEditor).toContain('import("./CodeEditor")');
    expect(lazyEditor).toContain("<Suspense");
  });

  it("不加载 Monaco 的界面只引用纯语言映射，不会把编辑器带进主 chunk", () => {
    const free = read("apps/web/src/components/FreeMode.tsx");
    expect(free).toContain('from "../editor-languages"');
    expect(free).not.toContain('from "../editor"');
    const languages = read("apps/web/src/editor-languages.ts");
    expect(languages).not.toContain("monaco");
  });

  it("自由模式、容器终端与 classic 课程按路由懒加载，主包不包含 KaTeX/xterm", () => {
    const app = read("apps/web/src/App.tsx");
    expect(app).toContain('lazy(() => import("./components/FreeMode")');
    expect(app).toContain('lazy(() => import("./components/ContainerShell")');
    expect(app).toContain('lazy(() => import("./components/ClassicCoursePage")');
    expect(app).toContain('lazy(() => import("./components/ClassicPreviewHost")');
    expect(app).not.toContain('import { FreeMode }');
    expect(app).not.toContain('import { ContainerShell }');
    expect(app).not.toContain('import { ClassicCoursePage }');
    expect(app).not.toContain('import { ClassicPreviewHost }');
    const free = read("apps/web/src/components/FreeMode.tsx");
    expect(free).toContain('await import("@codequest/runtime-shell/src/container-runtime")');
    expect(free).not.toContain('import { openAutomatedContainerSession');
  });

  it("Monaco 使用 ESM editor API 与五种 basic-languages，不打包 JSON/CSS/HTML/TS 语言服务", () => {
    const editor = read("apps/web/src/editor.ts");
    expect(editor).toContain('from "monaco-editor/esm/vs/editor/editor.api"');
    expect(editor).not.toMatch(/^import \* as monaco from "monaco-editor";/m);
    for (const language of ["javascript", "python", "cpp", "java", "shell"]) {
      expect(editor).toContain(`monaco-editor/esm/vs/basic-languages/${language}/${language}.contribution`);
    }
    expect(editor).not.toContain("language/json");
    expect(editor).not.toContain("language/css");
    expect(editor).not.toContain("language/html");
    const worker = read("apps/web/src/monaco-editor.worker.ts");
    expect(worker).not.toContain("language/typescript");
  });

  it("RPGJS 播放器残留组件与样式已删除，纯契约仍保留", () => {
    for (const component of ["ChallengeOverlay.tsx", "Workbench.tsx", "TerminalWorkbench.tsx"]) {
      expect(fs.existsSync(new URL(`../../apps/web/src/components/${component}`, import.meta.url)), component).toBe(false);
    }
    const styles = read("apps/web/src/styles.css");
    expect(styles).not.toContain(".rpgjs-");
    expect(styles).not.toContain(".course-preview-");
    expect(styles).not.toContain(".workbench");
    // 纯契约仍引用 Challenge/JudgeConfig，类型文件必须保留。
    expect(read("apps/web/src/contracts/rpgjs-player.ts")).toContain('from "../types"');
    expect(read("apps/web/src/types.ts")).toContain("export interface JudgeConfig");
  });
});
