# CodeQuest Docs

独立 Docusaurus 3 文档站，中文（`zh-Hans`）为默认语言，英文为第二语言。

## 开发与构建

在仓库根目录执行：

```bash
npm run dev:docs      # http://localhost:3000/docs/
npm run build:docs    # 输出 apps/web/dist/docs
npm run serve:docs    # 预览已构建站点
```

`build:docs` 必须接在学习端、管理面板与编辑器构建之后：学习端 Vite 会清空 `apps/web/dist`，Docusaurus 随后重新写入 `dist/docs`。根 `npm run build` 已保证该顺序并执行 `verify:build`。Wrangler 只监听文档源目录与配置，不监听整个 `apps/docs`，避免 `.docusaurus/**` 生成文件触发重建循环。

## 内容位置

- 中文正文：`docs/guide/`、`docs/editor/` 与 `docs/index.md`。
- 英文正文：`i18n/en/docusaurus-plugin-content-docs/current/`。
- 导航与站点配置：`sidebars.ts`、`docusaurus.config.ts`。
- 主题样式：`src/css/custom.css`。

`baseUrl` 是 `/docs/`，文档插件使用 docs-only 路由，因此正文路径为 `/docs/guide/*` 与 `/docs/editor/*`，英文路径增加 `/en/`。

## 静态托管与搜索

- 产物由 Cloudflare Static Assets 直接托管，`/docs` 不在 Worker `run_worker_first` 中，也不属于学习端 SPA 路由。
- `scripts/package-docs.mjs` 在 `apps/web/dist/_redirects` 生成精确页面规则，并把未知 `/docs/*`、`/docs/en/*` 分别代理到 Docusaurus 双语 404，避免全局 SPA fallback 返回学习端。规则不经过 Worker。
- 本地搜索使用 `@easyops-cn/docusaurus-search-local`，构建时生成 `search-index.json`，不请求 Algolia 或其他外部服务。
- Docusaurus 会生成首帧主题与 baseUrl 检查所需的内联脚本。静态文档路径不应用 Worker CSP；不得为文档放宽学习端或管理端 CSP。
- Docusaurus 3.10 的 CLI 不支持配置字段 `outDir`，输出目录由构建脚本的 `--out-dir ../web/dist/docs` 指定。
