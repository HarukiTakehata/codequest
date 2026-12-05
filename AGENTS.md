# AGENTS.md · CodeQuest 协作者规范

> 模板参照 March7thTeam/boardroom 的 AGENTS.md。本文件约束在此仓库内工作的 AI/人类协作者。

## 项目事实源

- 设计决策与排期的唯一事实源是 `docs/编程学习系统设计书.md`；改设计先改文档再动代码。
- 里程碑（M0-M7）与验收标准见设计书 §8；每个 PR 应注明所属里程碑。

## 命令约定

要求 Node.js >= 22.12.0。依赖安装统一走国内镜像：`npm --registry https://registry.npmmirror.com`。

```bash
npm install --registry https://registry.npmmirror.com
cp .dev.vars.example .dev.vars            # 填入 TOKEN_PEPPER
npm run db:migrate                        # 仅应用本地 D1 迁移
npm run dev                               # 构建学习端 + Wrangler：http://localhost:8787
```

需要前后端热更新时，分开运行：

```bash
npm run dev:api                           # Worker API：http://localhost:8787
npm run dev:web                           # 学习端 Vite：http://localhost:5173，代理 /api 与 /runtime
npm run dev:admin                         # 管理面板：http://localhost:5174，代理 /api 到 8787
npm run dev:docs                          # Docusaurus 文档热更新：http://localhost:3000/docs/
```

### 构建、测试与课程验收

```bash
npm run typecheck
npm run build:docs                        # Docusaurus → apps/web/dist/docs（中文默认、英文第二语言）
npm run build                             # 学习端 + 管理面板 + 编辑器 + Docusaurus + 构建校验
npm test                                  # 判题、运行时、后端、剧情与前端守卫
npm run validate:course
npm run test:admin                        # 管理面板 Chromium 交互验收；可用 CHROMIUM_PATH 指定浏览器
npm run test:web                          # 学习端路由 Chromium 验收；可用 C2W_BROWSER/CHROMIUM_PATH 指定浏览器
```

**发布线（2026-12-03 目标状态）**：main 只保留 classic 按关课程线，不再运行 `test:rpgjs*`；`npm run validate:course` 以 `courses/classic-demo` 为唯一发布课程基线。RPGJS 相关测试、脚本与命令随实现留在 `dev` 分支；命令后续按此目标收敛。

### Container Shell 浏览器验收

以下命令需要已生成的运行时工件、本地 R2 上传（仅 `test:runtime-route`）和 Chromium/Edge；用 `C2W_BROWSER` 指定可执行文件。

```bash
npm run container:list
npm run container:test                    # Podman 中五语言镜像真实编译/运行冒烟
npm run container:c2w -- all --no-build   # 转换为 runtime/cq-dev-<lang>.wasm.zst
npm run runtime:upload                    # 校验清单后上传本地 R2

npm run build:web
C2W_BROWSER=/path/to/chromium npm run test:terminal-vim
npm run test:shell-container -- /tmp/opencode/cq-dev-shell.wasm /path/to/chromium
C2W_BROWSER=/path/to/chromium npm run test:container-selector

# 另一个终端保持 npm run dev 运行：
C2W_BROWSER=/path/to/chromium npm run test:runtime-route
```

### 真实本地 D1 烟测

烟测会写入数据，只允许空数据库和本地 API。使用独立持久化目录，避免重置开发库：

```bash
npx wrangler d1 migrations apply codequest_local --local --persist-to /tmp/opencode/codequest-admin-smoke-db
npx wrangler dev --local --persist-to /tmp/opencode/codequest-admin-smoke-db --port 8787
# 另一个终端：
ADMIN_SMOKE_ALLOW_WRITE=1 npm run smoke:admin
```

脚本拒绝非本地 `ADMIN_API_URL`；不要把该写入开关用于远端或已有数据的数据库。

发布基线说明（2026-12-03 目标状态）：main 本次为**单提交发布、唯一 `migrations/0001_init.sql` 迁移基线**，且与 `db/schema.sql` 逐字节一致；发布线不维护旧版本迁移兼容，RPGJS 专用表/列已从基线删除。新库直接执行 `npm run db:migrate`；任何旧库（含旧 `0001`–`0006`）必须先备份，再用 `npm run db:reset` 删库重建并重新应用唯一基线。后续增量迁移与 RPGJS 相关迁移随对应分支另行引入，不回改已发布基线。

## 边界与红线

1. **不修改第三方技能/上游仓库**：RPGJS / CanvasEngine / PixiJS / container2wasm 等上游统一直接依赖，不 fork、不 patch `node_modules`；适配层写在主仓库。
2. **RPGJS 是 RPG 剧情课程唯一引擎，但 main/dev 发布线已拆分**：RPGJS 仍是未来 RPG 剧情方向，WebGAL/Terre、`start.txt` 剧本兼容层、PC 客户端、Docker 服务器版和 VPS 部署均已废除；RPG 剧情课程格式使用 TMX/TSX + 事件/数据库 + `artifact.json`。**2026-12-03 发布线拆分**：main 本次单提交发布只保留 classic 按关课程线与共享基础设施，RPGJS 的实现、编辑器/发布后端、demo 及测试/脚本/文档在 `dev` 分支以未提交 WIP 形式继续；main 只保留课程格式 schema、RPGJS 预览 postMessage 协议、player 数据模型、event 块类型等纯契约，不含实现、UI、路由或 `@rpgjs/*` 运行时依赖。**`classic` 按关课程（2026-11-29 用户批准的例外）是独立传统格式**，只有选关/对话/判题区，不含地图、事件或 Durable Object 房间，不初始化 RPGJS，也不引入第二套 RPG 引擎；它是 main 唯一发布课程基线（`courses/classic-demo`），与 RPGJS 包互斥，规则见设计书 §0、§2.6 与 `docs/按关挑战课程设计.md`。
3. **判题器是纯 TS 纯函数**：不引入浏览器/Node 专属 API，保证前端与 Worker 侧（防作弊回放）复用同一实现。
4. **用户代码只在浏览器 Worker/WASM 沙箱执行**：任何把学生代码放到主线程或 Cloudflare 服务端执行的改动直接拒绝。
5. **部署边界只允许 Cloudflare 与用户浏览器**：不得引入安装客户端、独立服务器、远程编辑器 SaaS 或运行时第三方热链。
6. 提交署名：Haruki Takehata <haruki-takehata@yang-qwq.top>。

## 测试与验收

- 每个里程碑先写验收标准（设计书 §8），实现完成以**实测证据**验收，不采信自报。
- 判题/运行时相关的改动必须附带可复现的测试用例（挑战 + 判题配置 + 预期结果）。
