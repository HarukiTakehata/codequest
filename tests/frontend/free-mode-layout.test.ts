import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");
const read = (path: string) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const block = (source: string, selector: string) =>
  source.match(new RegExp(`(?:^|\\n)\\s*${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "s"))?.[1] ?? "";

describe("自由模式测试点卡片布局", () => {
  const styles = read("apps/web/src/styles.css");
  const component = read("apps/web/src/components/FreeMode.tsx");

  it("自由网格保持单列，编辑器占满容器宽度", () => {
    for (const declaration of styles.match(/\.free-grid\s*\{[^}]*\}/g) ?? []) {
      expect(declaration).toContain("grid-template-columns: minmax(0, 1fr)");
    }
    expect(block(styles, ".editor-panel")).toContain("min-width: 0");
    expect(block(styles, ".editor-wrap-large")).toContain("width: 100%");
    expect(block(styles, ".editor-wrap-large")).toContain("height: clamp(375px, 56vh, 640px)");
  });

  it("桌面测试点为 auto-fill/minmax 卡片网格，卡片有独立视觉", () => {
    const cases = block(styles, ".free-cases");
    const list = block(styles, ".case-list");
    const card = block(styles, ".case-card");
    expect(cases).toContain("border-top: 1px solid hsl(var(--border))");
    expect(cases).toContain("border-left: 0");
    expect(list).toContain("grid-template-columns: repeat(auto-fill, minmax(280px, 1fr))");
    expect(list).toMatch(/gap:\s*(1[2-4]px|13px)/);
    expect(card).toContain("border: 1px solid");
    expect(card).toContain("border-radius: 14px");
    expect(card).toContain("background: hsl(var(--card))");
    expect(styles).toMatch(/\.case-card:hover\s*\{[^}]*box-shadow/);
    expect(block(styles, ".case-head")).toContain("grid-template-columns: 25px minmax(0, 1fr) 30px");
  });

  it("移动端 ≤680px 保持单列全宽，不新增网格", () => {
    const mobile = styles.match(/@media \(max-width: 680px\) \{([\s\S]*?)\n\}\n\n@media \(max-width: 420px\)/)?.[1] ?? "";
    expect(mobile).toContain(".case-list { grid-template-columns: 1fr;");
    expect(mobile).toContain(".case-card:hover { transform: none;");
    expect(mobile).not.toMatch(/\.case-list[^{]*\{[^}]*auto-fill/);
  });

  it("自由模式结构保持语义与可访问性", () => {
    expect(component).toContain('<section className="free-cases" aria-labelledby="free-cases-heading">');
    expect(component).toContain('<h2 id="free-cases-heading">');
    expect(component).toContain('<div className="case-list">');
    expect(component).toContain('className="case-card"');
    expect(component).toContain('aria-label={`${t("common.delete")}: ${test.name}`}');
  });
});
