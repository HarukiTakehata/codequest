import type { Config } from "@docusaurus/types";
import type { Options, ThemeConfig } from "@docusaurus/preset-classic";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";

const config: Config = {
  title: "CodeQuest",
  tagline: "从初始化、教学、创作到上课的完整操作说明",
  url: "https://example.invalid",
  baseUrl: "/docs/",
  trailingSlash: true,
  onBrokenLinks: "throw",
  onBrokenAnchors: "throw",
  markdown: { hooks: { onBrokenMarkdownLinks: "throw" } },
  favicon: "img/favicon.svg",
  organizationName: "codequest",
  projectName: "codequest",
  i18n: {
    defaultLocale: "zh-Hans",
    locales: ["zh-Hans", "en"],
    localeConfigs: {
      "zh-Hans": { label: "简体中文", direction: "ltr" },
      en: { label: "English", direction: "ltr" },
    },
  },
  presets: [
    ["classic", {
      docs: {
        routeBasePath: "/",
        remarkPlugins: [remarkMath],
        rehypePlugins: [rehypeKatex],
        sidebarPath: require.resolve("./sidebars.ts"),
        showLastUpdateAuthor: false,
        showLastUpdateTime: false,
      },
      blog: false,
      pages: false,
      theme: { customCss: require.resolve("./src/css/custom.css") },
      sitemap: { changefreq: "weekly", priority: 0.7 },
    } satisfies Options],
  ],
  plugins: [
    ["@easyops-cn/docusaurus-search-local", {
      docsRouteBasePath: "/",
      docsDir: ["docs", "i18n/en/docusaurus-plugin-content-docs"],
      indexDocs: true,
      indexBlog: false,
      indexPages: false,
      hashed: "query",
      language: ["zh", "en"],
      removeDefaultStopWordFilter: true,
      searchResultLimits: 8,
      searchBarShortcutKeymap: "mod+k",
    }],
  ],
  themeConfig: {
    navbar: {
      title: "CodeQuest 文档",
      hideOnScroll: false,
      items: [
        { type: "docSidebar", sidebarId: "guide", label: "使用指南", position: "left" },
        { type: "docSidebar", sidebarId: "editor", label: "编辑器", position: "left" },
        { type: "localeDropdown", position: "right", dropdownItemsBefore: [], dropdownItemsAfter: [] },
      ],
    },
    footer: {
      style: "dark",
      links: [
        { title: "开始使用", items: [{ label: "快速开始", to: "/guide/start" }, { label: "实例初始化", to: "/guide/setup" }] },
        { title: "创作课程", items: [{ label: "编辑器总览", to: "/guide/editor" }, { label: "课程包格式", to: "/guide/course-format" }] },
        { title: "学习与支持", items: [{ label: "学员课程", to: "/guide/learner" }, { label: "常见问题", to: "/guide/faq" }] },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} CodeQuest.`,
    },
    colorMode: {
      defaultMode: "light",
      disableSwitch: false,
      respectPrefersColorScheme: true,
    },
    docs: {
      sidebar: { hideable: true },
    },
    metadata: [
      { name: "description", content: "CodeQuest 使用文档：实例初始化、课程创作、classic 按关挑战、RPGJS 地图课程、运行环境与账号权限。" },
    ],
  } satisfies ThemeConfig,
};

export default config;
