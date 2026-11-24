import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, en, zh } from "@codequest/i18n";
import { describe, expect, it } from "vitest";
import App from "../../apps/editor/src/App";
import { ThemeProvider } from "../../apps/editor/src/theme/ThemeProvider";

function render(locale: "zh" | "en") {
  return renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale },
    createElement(ThemeProvider, { defaultTheme: "light" }, createElement(App))));
}

describe("M6d classic 编辑器界面与 i18n", () => {
  it("服务端渲染默认进入 classic 编辑器并保留导入导出入口", () => {
    const html = render("zh");
    expect(html).toContain('data-testid="classic-workspace"');
    expect(html).toContain('data-testid="classic-add-level"');
    expect(html).toContain('data-testid="classic-add-dialogue"');
    expect(html).toContain('data-testid="import-classic"');
    expect(html).toContain('data-testid="export-classic"');
    expect(html).toContain("经典按关课程");
  });

  it("英文文案齐全，语言切换按钮只包含单个图标且保留菜单 ARIA", () => {
    const html = render("en");
    expect(html).toContain("Course info");
    expect(html).toContain("Import JSON");
    expect(html).toContain("Levels");
    const toggle = /<button[^>]*data-testid="language-switcher"[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1] ?? "";
    expect(toggle).toContain("<svg");
    expect(toggle).not.toContain("English");
    expect(toggle).not.toContain("中文");
    expect(toggle).not.toContain("chevron");
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');

    const editorKeys = Object.keys(en).filter((key) => key.startsWith("editor."));
    expect(editorKeys.length).toBeGreaterThan(40);
    for (const key of editorKeys) expect(zh).toHaveProperty(key);
  });
});
