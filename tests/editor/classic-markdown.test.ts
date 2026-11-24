import { describe, expect, it } from "vitest";
import { renderClassicMarkdown } from "../../apps/editor/src/classic/markdown";

describe("classic teacher Markdown", () => {
  it("renders Markdown structure and highlights fenced code", () => {
    const html = renderClassicMarkdown("# 教师笔记\n\n**重点**：`stdout`\n\n```javascript\nconst answer = 42;\n```");
    expect(html).toContain("<h1>教师笔记</h1>");
    expect(html).toContain("<strong>重点</strong>");
    expect(html).toContain("<code>stdout</code>");
    expect(html).toContain('class="hljs-keyword"');
    expect(html).toContain("const");
  });

  it("escapes raw HTML instead of creating active elements", () => {
    const html = renderClassicMarkdown('<script>window.__teacherMarkdown = true</script>\n\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
  });

  it("renders inline, display, bracket and fenced math with KaTeX", () => {
    const html = renderClassicMarkdown("行内 $a^2+b^2=c^2$，反斜杠 \\(x+1\\)。\n\n$$\\frac{a}{b}$$\n\n\\[y=2\\]\n\n```math\nz=3\n```");
    expect(html.match(/class="katex"/g)?.length).toBeGreaterThanOrEqual(4);
    expect(html).toContain('class="katex-display"');
    expect(html).not.toContain("$a^2+b^2=c^2$");
  });

  it("does not parse dollar signs inside inline or fenced code", () => {
    const html = renderClassicMarkdown("`$x$`\n\n```text\n$y$\n```");
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("$x$");
    expect(html).toContain("$y$");
  });

  it("degrades invalid formulas without breaking the preview", () => {
    expect(() => renderClassicMarkdown("$\\frac{a}{$")).not.toThrow();
    expect(renderClassicMarkdown("$\\frac{a}{$")).toContain("katex-error");
  });

  it("allows only safe links, adds rel and never emits remote images", () => {
    const html = renderClassicMarkdown("[https](https://example.com) [mail](mailto:a@example.test) [bad](javascript:alert(1)) ![remote alt](https://example.test/image.png)");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="mailto:a@example.test"');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain("<img");
    expect(html).toContain("remote alt");
  });

  it("keeps KaTeX trust disabled for links and HTML extensions", () => {
    const html = renderClassicMarkdown("$\\href{javascript:alert(1)}{unsafe}$ $\\htmlClass{unsafe}{x}$");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('class="unsafe"');
  });
});
