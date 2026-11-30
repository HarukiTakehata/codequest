import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownContent } from "../../packages/markdown-ui/src/MarkdownContent";

describe("shared safe Markdown content", () => {
  it("renders Markdown, KaTeX and caller attributes through one component", () => {
    const html = renderToStaticMarkup(createElement(MarkdownContent, {
      source: "**重点**：$a^2+b^2=c^2$",
      className: "classic-problem-markdown",
      "data-testid": "markdown-content",
    }));
    expect(html).toContain('class="markdown-body classic-problem-markdown"');
    expect(html).toContain("<strong>重点</strong>");
    expect(html).toContain('class="katex"');
    expect(html).toContain('data-testid="markdown-content"');
  });
});
