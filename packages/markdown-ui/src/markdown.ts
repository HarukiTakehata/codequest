import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import { katex } from "@mdit/plugin-katex";

function safeLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: true,
  highlight(code, language) {
    const name = language?.trim().split(/\s+/, 1)[0];
    if (!name || !hljs.getLanguage(name)) return "";
    return hljs.highlight(code, { language: name }).value;
  },
}).use(katex, {
  delimiters: "all",
  mathFence: true,
  throwOnError: false,
  trust: false,
  strict: "ignore",
  logger: (code) => code === "htmlExtension" ? "ignore" : undefined,
});

markdown.validateLink = safeLink;
markdown.renderer.rules.link_open = (tokens, idx, options, _env, renderer) => {
  tokens[idx].attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, idx, options);
};

// Course content never loads remote images. Preserve the author-provided alt text.
markdown.renderer.rules.image = (tokens, idx) => markdown.utils.escapeHtml(tokens[idx].content);

/** Render untrusted course/teacher Markdown as safe HTML with local KaTeX math. */
export function renderMarkdown(source: string): string {
  return markdown.render(source);
}
