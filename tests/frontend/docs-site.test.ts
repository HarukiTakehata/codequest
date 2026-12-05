import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const docsRoot = join(repositoryRoot, "apps/docs");
const guideIds = [
  "start", "setup", "admin", "editor", "course-format", "classic", "learner", "free",
  "container", "accounts", "assets", "faq", "limits",
];

function read(relativePath: string): string {
  return readFileSync(join(docsRoot, relativePath), "utf8");
}

function readRepositoryFile(relativePath: string): string {
  return readFileSync(join(repositoryRoot, relativePath), "utf8");
}

function markdownFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : entry.name.endsWith(".md") ? [path] : [];
  });
}

describe("独立 Docusaurus 文档站", () => {
  it("中文指南覆盖 classic、课程包格式、编辑器与素材，旧 editor 章节已收敛", () => {
    expect(readdirSync(join(docsRoot, "docs/guide")).filter((name) => name.endsWith(".md")).sort())
      .toEqual(guideIds.map((id) => `${id}.md`).sort());
    for (const id of ["editor", "course-format", "classic", "admin"]) {
      expect(existsSync(join(docsRoot, `docs/guide/${id}.md`)), id).toBe(true);
      expect(existsSync(join(docsRoot, `i18n/en/docusaurus-plugin-content-docs/current/guide/${id}.md`)), id).toBe(true);
    }
    expect(existsSync(join(docsRoot, "docs/editor"))).toBe(false);
    expect(existsSync(join(docsRoot, "i18n/en/docusaurus-plugin-content-docs/current/editor"))).toBe(false);
    expect(existsSync(join(docsRoot, "docs/index.md"))).toBe(true);
  });

  it("每个中英文页面都有 front matter 标题和正文", () => {
    const zhFiles = markdownFiles(join(docsRoot, "docs"));
    const enRoot = join(docsRoot, "i18n/en/docusaurus-plugin-content-docs/current");
    const enFiles = markdownFiles(enRoot);
    expect(enFiles).toHaveLength(zhFiles.length);
    for (const file of [...zhFiles, ...enFiles]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toMatch(/^---\n/);
      expect(source, file).toMatch(/\ntitle: .+\n/);
      expect(source, file).toContain("\n---\n\n# ");
      expect(source.trim().length, file).toBeGreaterThan(150);
      expect(source, file).not.toMatch(/\/home\/|SECRET\s*=|token\s*=/i);
    }
  });

  it("英文是第二语言且主要页面已翻译", () => {
    expect(read("i18n/en/docusaurus-plugin-content-docs/current/guide/classic.md"))
      .toContain("level selection, dialogue, and the judging workbench");
    expect(read("i18n/en/docusaurus-plugin-content-docs/current/guide/editor.md"))
      .toContain("# Teachers and the editor");
    expect(read("i18n/en/docusaurus-plugin-content-docs/current/guide/course-format.md"))
      .toContain("# Course pack format");
    expect(read("i18n/en/docusaurus-theme-classic/navbar.json")).toContain("User guide");
    expect(read("docusaurus.config.ts")).toContain('defaultLocale: "zh-Hans"');
    expect(read("docusaurus.config.ts")).toContain('locales: ["zh-Hans", "en"]');
  });

  it("站点使用 /docs/、静态输出、严格链接检查和本地搜索", () => {
    const config = read("docusaurus.config.ts");
    expect(config).toContain('baseUrl: "/docs/"');
    expect(config).toContain('trailingSlash: true');
    expect(config).toContain('onBrokenLinks: "throw"');
    expect(config).toContain('routeBasePath: "/"');
    expect(config).toContain('@easyops-cn/docusaurus-search-local');
    expect(read("package.json")).toContain('docusaurus build --out-dir ../web/dist/docs');
    expect(read("package.json")).toContain("package-docs.mjs");
    expect(readRepositoryFile("scripts/package-docs.mjs")).toContain('/docs/* /docs/404/ 200');
  });

  it("文档站注册本地 KaTeX 支持并在 classic 页展示真实公式", () => {
    const config = read("docusaurus.config.ts");
    expect(config).toContain('import remarkMath from "remark-math";');
    expect(config).toContain('import rehypeKatex from "rehype-katex";');
    expect(config).toContain("remarkPlugins: [remarkMath]");
    expect(config).toContain("rehypePlugins: [rehypeKatex]");
    expect(config).not.toContain("trust:");

    const docsPackage = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
    };
    expect(docsPackage.dependencies).toMatchObject({
      "remark-math": "^6.0.0",
      "rehype-katex": "^7.0.1",
      katex: "^0.16.47",
    });

    const css = read("src/css/custom.css");
    expect(css).toMatch(/^@import ["']katex\/dist\/katex\.min\.css["'];/);
    expect(css).toMatch(/\.katex-display\s*\{[^}]*overflow-x:\s*auto;/s);

    for (const { path, heading } of [
      { path: "docs/guide/classic.md", heading: "## Markdown 与数学公式" },
      {
        path: "i18n/en/docusaurus-plugin-content-docs/current/guide/classic.md",
        heading: "## Markdown and mathematical formulas",
      },
    ]) {
      const page = read(path);
      expect(page, path).toContain(heading);
      expect(page, path).toContain("$...$");
      expect(page, path).toContain("$$...$$");
      expect(page, path).toContain("\\(...\\)");
      expect(page, path).toContain("\\[...\\]");
      expect(page, path).toContain("$a^2+b^2=c^2$");
      expect(page, path).toContain("$$\n\\frac{a}{b}\n$$");
    }
  });

  it("文档站为 Docusaurus 内联脚本生成 CSP 哈希并静态登记资源路由", () => {
    const packageDocs = readRepositoryFile("scripts/package-docs.mjs");
    expect(packageDocs).toContain("inlineScriptHashes");
    expect(packageDocs).toContain('createHash("sha256")');
    expect(packageDocs).toContain("https://static.cloudflareinsights.com");
    expect(packageDocs).toContain("https://cloudflareinsights.com");
    expect(packageDocs).toContain("font-src 'self' data:");
    expect(packageDocs).toContain("! Content-Security-Policy");
    expect(packageDocs).toContain("assetPrefixes");
    // 动态 /docs/assets/* 会先被 /docs/* 404 回退命中，资源必须生成为静态规则。
    expect(packageDocs).not.toMatch(/\/docs\/(?:en\/)?(?:assets|img)\/\*/);
    expect(packageDocs).not.toContain("script-src 'unsafe-inline'");
  });

  it("学习端旧文档实现已删除，导航只保留静态站入口", () => {
    for (const path of [
      "apps/web/src/docs", "apps/web/src/components/DocsPage.tsx",
      "apps/web/src/i18n/docs-en.ts", "apps/web/src/i18n/docs-zh.ts",
    ]) expect(existsSync(join(repositoryRoot, path)), path).toBe(false);
    expect(readRepositoryFile("apps/web/src/components/AppShell.tsx")).toContain('href="/docs/"');
    expect(readRepositoryFile("apps/web/src/router.ts")).not.toContain('name: "docs"');
  });
});
