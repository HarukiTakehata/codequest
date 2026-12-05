# CodeQuest · classic 按关编程学习系统

> 设计书：[docs/编程学习系统设计书.md](docs/编程学习系统设计书.md)（v0.9.1，2026-12-03）

CodeQuest 把课程组织为**章节与关卡**：学员阅读剧情对话、在浏览器里写代码、直接运行并按 OI 输入输出比对判题；服务端确认通过并完成出场对话后才解锁下一关。支持 **C/C++（wasm-clang）、Shell（container2wasm 真实容器）、JavaScript、Python（Pyodide）、Java（teavm-javac）** 五种语言，学生代码全部在浏览器 Worker/WASM/容器沙箱内执行，零安装。

## 发布线

**main 是 classic-only 单提交发布线**，只交付 classic 按关课程与共享基础设施：账号 / 初始化 / 改密、管理面板、classic 学习端与 classic 编辑器、五语言运行时、自由模式、Container Shell / Inspector 与美术素材。

RPGJS 剧情线的实现、编辑器 / 发布后端、demo、测试、脚本与设计文档在 `dev` 分支继续。main 只保留课程格式 schema、预览 postMessage 协议、player 数据模型与 event 块类型等纯契约，不安装 `@rpgjs/*`，也不含 RPGJS 路由、UI 或 Durable Object 房间。详见设计书 §0。

**发布基线**：

- 唯一课程基线是 `courses/classic-demo`，`npm run validate:course` 固定校验它。
- 唯一迁移是 `migrations/0001_init.sql`，与 `db/schema.sql` 逐字节一致；不维护旧版本迁移兼容。
- 课程上传只接受 `classic/course.json`；根 `course.json`、`start.txt`、WebGAL 剧本与 RPGJS `project.json` 包一律拒绝。
- 旧库（含旧 `0001`–`0006`）必须先备份，再用 `npm run db:reset` 重建本地库。

## 快速开始

要求 Node.js >= 22.12.0。依赖安装统一走国内镜像。

```bash
npm install --registry https://registry.npmmirror.com
cp .dev.vars.example .dev.vars            # 填入 TOKEN_PEPPER
npm run db:migrate                        # 应用唯一 0001 迁移
npm run dev                               # 构建学习端 + Wrangler：http://localhost:8787
```

需要前后端热更新时分开运行：

```bash
npm run dev:api                           # Worker API：http://localhost:8787
npm run dev:web                           # 学习端 Vite：http://localhost:5173
npm run dev:admin                         # 管理面板：http://localhost:5174
npm run dev:editor                        # classic 编辑器：http://localhost:5175
npm run dev:docs                          # Docusaurus：http://localhost:3000/docs/
```

## 验收命令

```bash
npm test                                  # 判题、运行时、后端、classic 与前端守卫
npm run typecheck                         # 根 + web/admin/editor/docs 五工程
npm run build:docs                        # 公开文档，broken links/anchors 必须为 0
npm run validate:course                   # courses/classic-demo
npm run test:admin                        # 管理面板 Chromium 交互验收
npm run test:web                          # 学习端路由 Chromium 验收
npm run test:editor                       # classic 编辑器 Chromium 验收
npm run test:classic-preview-toc          # classic 编辑器 iframe 预览与目录
npm run test:classic-markdown             # classic Markdown/KaTeX
```

Container Shell 浏览器验收需要已生成的运行时工件、本地 R2 上传（仅 `test:runtime-route`）和 Chromium/Edge；用 `C2W_BROWSER` 指定可执行文件。

```bash
npm run container:list
npm run container:test
npm run container:c2w -- all --no-build   # 转换为 runtime/cq-dev-<lang>.wasm.zst
npm run runtime:upload                    # 校验清单后上传本地 R2

npm run build:web
C2W_BROWSER=/path/to/chromium npm run test:terminal-vim
npm run test:shell-container -- /tmp/opencode/cq-dev-shell.wasm /path/to/chromium
C2W_BROWSER=/path/to/chromium npm run test:container-selector

# 另一个终端保持 npm run dev 运行：
C2W_BROWSER=/path/to/chromium npm run test:runtime-route
```

c2w 工件使用 `zstd -T0 --ultra -22 --long=26` 从 raw `.wasm` 文件压缩，构建机需安装 `zstd` CLI。

全量 `npm run build` 会构建学习端、管理面板、classic 编辑器、Docusaurus 并执行 `verify:build`，由发布门禁统一执行。第三方工件许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 仓库布局

| 路径 | 内容 |
| --- | --- |
| `docs/` | 设计书、classic 课程设计、管理面板、管理面板 API、Container Shell、自由模式 |
| `src/` / `migrations/` | Workers 后端（Hono + D1 适配层）：登录、发号、进度、classic 课程与上传 |
| `apps/web` | 学习端 SPA（React + Monaco + classic 播放器 + Container Shell） |
| `apps/admin` | 管理面板 SPA（批量发号、账号、课程、审计）；生产构建输出到 `apps/web/dist/admin/` |
| `apps/editor` | classic 课程编辑器（课程/关卡/对话/测试用例/媒体/校验/发布/学生预览） |
| `apps/docs` | Docusaurus 公开文档（中文默认、英文第二语言） |
| `packages/judge` | 判题器（纯 TS，前后端共用同一实现） |
| `packages/runtime-*` | 五语言运行时（js / pyodide / clang / java / shell） |
| `packages/classic-dialogue-ui` | classic 对话组件与播放状态机 |
| `courses/classic-demo` | 唯一发布课程基线 |
| `assets/` | Kenney CC0 素材与 media-index |
| `scripts/` | 课程验收、容器构建、c2w、R2 上传与浏览器验收 |

## 文档

- [编程学习系统设计书](docs/编程学习系统设计书.md)：唯一事实源；§0 说明 main / dev 发布线。
- [按关挑战课程设计](docs/按关挑战课程设计.md)：classic 格式、解锁状态机与判题。
- [管理面板](docs/管理面板.md) 与 [管理面板 API](docs/管理面板API.md)。
- [Container Shell](docs/Container-Shell.md)。
- [自由模式](docs/自由模式.md)。
- [AI 交互接口调研](docs/AI交互接口设计.md)：driver.js 代码级引导、Monaco 高亮与编辑器读写接口现状（提案，未实现）。
- 公开使用文档在 `apps/docs/docs`，构建后随站点发布到 `/docs/`。

RPGJS 设计文档、历史状态与选型记录已移 `dev` 或压缩进 `.opencode/skills/`；main 不再维护这些历史文档。

## 部署边界

只允许 Cloudflare 与用户浏览器：Cloudflare Worker + D1 + R2 提供鉴权、课程与运行时工件，UI、渲染和学生代码执行全部在用户浏览器。不引入 VPS、安装客户端、Docker 服务器版、远程编辑器 SaaS 或运行时第三方热链。学生代码永远不在 Cloudflare 服务端执行。

## 协作约定

见 [AGENTS.md](AGENTS.md)。设计决策先改设计书再动代码；判题/运行时改动必须附可复现的测试用例。
