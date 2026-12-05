---
name: CodeQuest 维护
description: 维护 CodeQuest classic 发布线：学习端、classic 编辑器、管理面板、五语言运行时、Container Shell、R2 工件、课程包与浏览器验收
---

# CodeQuest 维护流程

本 skill 记录 main 发布线当前可复现的维护步骤与不变量。所有命令在仓库根目录执行，要求 Node.js >= 22.12.0；依赖安装统一使用 `npm --registry https://registry.npmmirror.com`。

## 1. 发布线与分支

- **main 是 classic-only 单提交发布线**：账号 / 初始化 / 改密、管理面板、classic 学习端与 classic 编辑器、五语言运行时、自由模式、Container Shell / Inspector、美术素材。
- **RPGJS 全部实现、编辑器 / 发布后端、demo、测试、脚本与设计文档在 `dev` 分支**；main 不安装 `@rpgjs/*`，也没有 RPGJS 路由、UI 或房间。
- main 只保留**纯契约**，供未来接回实现：
  - `src/lib/course-format.ts`：RPGJS 课程格式 schema、event 块与条件类型；
  - `packages/event-runtime`：type-only 事件契约；
  - `src/lib/rpgjs/preview-protocol.ts`：RPGJS 预览 postMessage 协议；
  - `apps/web/src/contracts/rpgjs-player.ts`：player 数据模型；
  - `src/lib/classic/preview-protocol.ts`：classic 编辑器 iframe 预览协议（classic 实现保留）。
- `courses/classic-demo` 是唯一发布课程基线；`npm run validate:course` 固定校验它。
- 不要把 dev 的 RPGJS 文件、依赖或测试合回 main；恢复 RPGJS 需另开里程碑并重新验收。

## 2. 项目结构与模块职责

| 路径 | 职责 |
|---|---|
| `src/routes/` | Worker API：`auth` / `setup` / `me` / `admin` / `admin-settings` / `courses` / `classic` / `editor` / `freeform` / `progress` / `password-reset` / `runtime-assets` |
| `src/lib/classic/` | classic 格式校验、关卡/对话校验、进度状态机、attempt 幂等、completion、对话重放、判题适配、R2/D1 读取 |
| `src/lib/course.ts` | 课程包入口判定、1.5 MB 限制、D1 元数据 + R2 正文、版本 CAS |
| `src/lib/course-access.ts` | 班级可见性；教师/管理员不受限，学生必须匹配班级 |
| `src/db/` | `Database` / `DbStatement` 契约与 D1 适配器；业务层不直接依赖 D1 类型 |
| `apps/web` | 学习端 SPA：登录、课程、classic 播放器、自由模式、Container Shell |
| `apps/admin` | 管理面板 SPA：发号、账号、课程上下架、审计、维护环境 |
| `apps/editor` | **classic 课程编辑器**：课程/关卡/对话/测试用例/媒体/校验/发布与学生预览 |
| `apps/docs` | Docusaurus 公开文档，中文默认、英文 i18n |
| `packages/judge` | 纯 TS 判题器，前端与 Worker 共用 |
| `packages/runtime-js` / `runtime-pyodide` / `runtime-clang` / `runtime-java` / `runtime-shell` | 五语言运行时 |
| `packages/classic-dialogue-ui` / `markdown-ui` / `i18n` / `setup-ui` | 共享 UI、Markdown/KaTeX、字典与初始化向导 |
| `assets/kenney` + `assets/media-index.json` | CC0 素材与媒体索引；运行时不得热链第三方地址 |
| `courses/classic-demo` | 唯一发布课程基线 |
| `scripts/` | 容器构建、c2w、R2 上传、课程验收、浏览器 E2E、烟测 |

## 3. 本地开发与基础验收

```bash
npm install --registry https://registry.npmmirror.com
cp .dev.vars.example .dev.vars   # 填入 TOKEN_PEPPER
npm run db:migrate
npm run dev                      # 构建学习端 + Wrangler，http://localhost:8787
```

需要热更新时分开运行：

```bash
npm run dev:api                  # Worker API：8787
npm run dev:web                  # 学习端 Vite：5173，代理 /api 与 /runtime
npm run dev:admin                # 管理面板：5174，代理 /api
npm run dev:editor               # classic 编辑器：5175
npm run dev:docs                 # Docusaurus：3000/docs/
```

基础验收（按改动范围选择，不要每次跑全量）：

```bash
npm test                         # vitest：判题、运行时、后端、classic、前端守卫
npm run typecheck                # 根 + web/admin/editor/docs 五工程
npm run build:docs               # Docusaurus，broken links/anchors 为 throw
npm run validate:course          # courses/classic-demo
```

## 4. 数据库、存储与迁移

- **唯一迁移**是 `migrations/0001_init.sql`，必须与 `db/schema.sql` 逐字节一致；测试会断言迁移目录只有 `0001_init.sql`。
- main **不维护旧版本迁移兼容**。任何旧库（含旧 `0001`–`0006`）先备份，再执行 `npm run db:reset` 删本地库重建。
- `npm run db:reset` 只重置本地 D1，带 `--yes`；可用 `--persist-to` 指向独立目录。**绝不用于远端**。
- 本地 D1 状态在 `.wrangler/state/v3/d1`；本地 R2 状态在 `.wrangler/state/v3/r2`。需要干净 R2 时只删除本地该目录，再重新 `npm run runtime:upload`，不要碰线上桶。
- R2 三个绑定：`CQ_SHELL`（公开壳/运行时）、`CQ_CONTENT`（鉴权课程内容与媒体）、`CQ_SEALED`（无客户端读路由，密封判题与整包）。
- 课程包编码后上限 **1.5 MB**；配置 `CQ_SEALED` 时正文写 R2、D1 只存元数据；未配置时本地回退 D1 `pack_json`。
- 运行时工件放 R2 `codequest-shell/runtime/`，不能放 `apps/web/public/`：单文件超过 Workers Assets 25 MiB 上限。

## 5. 鉴权、角色、课程上传、classic 进度与判题不变量

### 鉴权与角色

- 三角色：`student` / `teacher` / `admin`。教师可发学生账号、管理学生、创作与发布课程；管理员另可管理教师/管理员、审计、实例设置、班级可见性。
- 账号由教师/管理员发放，注册默认关闭；临时密码首次登录必须修改。改密成功撤销全部会话。
- 管理端不能重置自己的密码（403 `CANNOT_RESET_OWN_PASSWORD`）；系统始终保留至少一个活跃管理员（409 `LAST_ACTIVE_ADMIN`）。
- 课程、进度、classic 与编辑器接口都要求会话；未登录深链接先跳登录并回跳。一次性领取链接 24 小时、只能领取一次。

### 课程上传

- main **只接受 `classic/course.json`**。缺少入口返回 400；出现 `project.json`、`maps/`、`tilesets/`、`events/`、`database/`、`artifact.json` 或根 `course.json` / `start.txt` 返回 422。
- 同一包同时出现 RPGJS 与 classic 入口按非法包拒绝；classic 包不得包含 RPGJS 目录。
- 同 slug 上传创建新版本并启用；课程 id 必须稳定；版本冲突走 CAS，不覆盖并发写入。
- 学生只收到 `enabled=1` 且按班级可见的课程；不可见课程的详情、整包、单文件与 classic 接口统一 404。
- 学生代码、源码与 sealed 判题永不下发到客户端；`CQ_SEALED` 没有客户端读路由。

### classic 进度与判题

- **只有服务端确认**判题通过、出场对话完成并原子写入后，下一关才解锁；本地通过、断线、双击都不能提前解锁。
- attempt 请求只带每用例 `stdout/stderr/exitCode`、代码 SHA-256、课程版本、关卡/挑战 id 与对话轨迹；**不带学生源码**。
- `passed = 所有 testcase 通过 && 所有 required runtimeChecks 通过`。c2w 运行时检查是门槛，不替代 stdio 判题，也不产生测试点 diff。
- 对话变量由服务端按 intro → reward → outro 重放；客户端不能直接提交 `variables` / `points` / `passed`。
- 测试用例三级可见性：`public` 显示输入/输出与结果，`title` 只显示标题与通过情况，`hidden` 只显示整组通过率；服务端始终持有完整 expected。
- 同一 `attemptId + codeHash + courseVersion` 重试返回原回执；同 attemptId 不同 hash/version 返回 409。进度用 revision CAS，失败不改变解锁。
- 已完成关卡可重练，只更新最高分/尝试次数，不重复发奖，不锁回后续关。
- 解锁：`sequential` 要求紧邻前一关 completed；`condition` 只能引用 `levelPassed`、课程变量与 `all/any/not`，且至少含一个 `levelPassed`。
- 纯剧情关省略 `challenge`，完成对话即可通关；含挑战的关卡必须走 attempt + completion。

## 6. 五语言运行时与能力边界

- **JS**：Web Worker 执行，劫持 `console`、逐行 stdin，stdout 上限 1 MiB。
- **Python**：Pyodide，动态导入本地 `/pyodide/pyodide.mjs`，禁止 `importScripts` 与 CDN。`os.system` / `os.kill` / `exec*` / `spawn*` / `popen` 必须 stub；`sys.exit` 由 harness 捕获；`os.getpid` 是假值。
- **C/C++**：`@live-codes/clang-wasm` 浏览器内真编译；编译错误回填 Monaco；仅显式 `__template_wasm_base64` 时走模板 WASM。
- **Java**：`@live-codes/java-wasm`（teavm-javac，Vsprocessing fork）；用 `java.io`，不要教 `java.nio.file`（stub 会抛 UnsupportedOperation）；`java.net` Socket 不支持。
- **Shell**：container2wasm 常驻真实容器；脚本判题、文件检查与交互终端复用同一会话。
- 文件系统/网络边界：Pyodide 有内存 FS 与 fetch；JS 是唯一可教真实 `fetch`/`WebSocket` 的层；C++ 只有内存 FS、无 socket；Java 只有 `HttpURLConnection` 层；容器默认禁网，仅容器内 loopback 与内部虚拟网。
- 跨会话持久化统一由宿主层（IndexedDB/后端）承担，不依赖各运行时内建能力；容器内持久只在会话内，重置/退出清理。
- 判题器 `packages/judge` 保持纯 TS，不接触运行时，不引入浏览器/Node 专属 API。
- 用户代码只在浏览器 Worker/WASM/容器内执行；主线程不得 `eval`，Worker 不得执行学生源码。

## 7. Container Shell 当前架构

- `apps/web/src/features.ts` 的 `CONTAINER_SHELL_ENABLED = true`；课程列表入口与 `/container` 共用该开关。
- `packages/runtime-shell/src/container-runtime.ts` 是唯一 Shell 运行时：`openContainerSession()` 供交互终端，`openAutomatedContainerSession()` 供脚本判题与自由模式复用。
- 进入 Shell 题、探索关、自由模式 Shell 或独立终端即启动容器；运行/测试点复用同一会话；手动重置关闭旧会话再开新会话；退出关闭。
- `presetFiles` 与 stdin 通过 `/bin/busybox base64` 真实写入容器；Shell 路径必须是绝对路径。
- 自动会话使用 `stty -echo`，以结果标记回收 stdout/stderr；每次运行独立临时目录、FIFO、超时看门狗与 1 MiB 输出上限。
- `file-exists` / `command-stdout` 在同一容器内探测，不使用前端文件快照。
- xterm 只传输字节，不解析命令、不伪造提示符、不做本地行编辑。
- TTY 尺寸只在启动前测量一次并 `stty rows/cols`；**不要恢复动态 fit**，当前纯 WASI c2w 没有 PTY resize 通道。
- 固定 `@xterm/xterm@5.5.0`；6.0.0 的 `requestMode` 会被 Vite/esbuild 压缩坏，导致 vim DECRQM 崩溃。
- c2w stdout 没有可靠 EOF；自动会话必须用结果标记或 `onExit` 完成，不能 `for await` 等 `done`。

## 8. 镜像、c2w 与 R2 工件

> 完整镜像 / Inspector 流程见 `container-image-maintenance` skill。

- 五个 Alpine 3.22 镜像：`cq-dev-shell:cn`、`cq-dev-cpp:cn`、`cq-dev-java:cn`、`cq-dev-python:cn`、`cq-dev-javascript:cn`；均含 git/vim/nano。
- 五个工件：`runtime/cq-dev-shell.wasm.zst`、`cq-dev-cpp.wasm.zst`、`cq-dev-java.wasm.zst`、`cq-dev-python.wasm.zst`、`cq-dev-javascript.wasm.zst`。
- `npm run container:list` 列表；`npm run container -- all --test` 构建并冒烟；`npm run container:c2w -- all --no-build` 转换；`npm run runtime:upload` 校验清单后上传本地 R2。
- `build-c2w.mjs` 同步 `runtime/container-environments.json` 与 `apps/web/public/container-environments.json`。
- R2 路由返回 zstd 原始字节，`Content-Type: application/wasm`，**不设置 `Content-Encoding`**；Worker 按 zstd magic 用原生 `DecompressionStream("zstd")` 或 `fzstd` 解压，并兼容旧 gzip。缓存键与 SHA-256 都针对压缩字节。
- 默认构建移除 `--net socket`；只有 inspector 会话按 `__CQ_NETWORK__` 启用内部虚拟网。不要恢复无条件 `--net`，guest 会等没有对端的 DHCP。

## 9. 命令矩阵与验收

| 目的 | 命令 |
|---|---|
| 单元/后端/前端守卫 | `npm test` |
| 类型 | `npm run typecheck` |
| 公开文档 | `npm run build:docs`（broken links/anchors 必须为 0） |
| 课程包 | `npm run validate:course`（固定 `courses/classic-demo`） |
| 管理面板 E2E | `npm run test:admin`（可用 `CHROMIUM_PATH`） |
| 学习端路由 E2E | `npm run test:web`（可用 `C2W_BROWSER` / `CHROMIUM_PATH`） |
| classic 编辑器 E2E | `npm run test:editor` |
| classic 预览目录 | `npm run test:classic-preview-toc` |
| classic Markdown/KaTeX | `npm run test:classic-markdown` |
| 终端 vim | `C2W_BROWSER=... npm run test:terminal-vim` |
| Shell 容器 | `npm run test:shell-container -- <wasm> <browser>` |
| Inspector | `npm run test:container-inspector -- <wasm>` |
| classic c2w | `npm run test:classic-c2w -- <wasm>` |
| 容器选择器 | `C2W_BROWSER=... npm run test:container-selector` |
| R2 运行时路由 | 先 `npm run dev`，再 `C2W_BROWSER=... npm run test:runtime-route` |
| 真实本地 D1 烟测 | `ADMIN_SMOKE_ALLOW_WRITE=1 npm run smoke:admin`（只允许空本地库） |

- 全量 `npm run build`（web + admin + editor + docs + `verify:build`）由发布负责人在最终门禁执行；文档改动至少跑 `npm run build:docs`。
- 真实 D1 烟测使用独立目录，避免重置开发库：

```bash
npx wrangler d1 migrations apply codequest_local --local --persist-to /tmp/opencode/codequest-admin-smoke-db
npx wrangler dev --local --persist-to /tmp/opencode/codequest-admin-smoke-db --port 8787
ADMIN_SMOKE_ALLOW_WRITE=1 npm run smoke:admin
```

## 10. 无兼容策略与旧格式拒绝

- 数据库：唯一 `0001_init.sql`，不回改已发布基线；旧库一律 `db:reset` 重建。
- 课程：只接受 `classic/course.json`；根 `course.json` / `start.txt` / WebGAL 剧本 / RPGJS `project.json` 全部 422 并提示迁移或已移 dev。
- 运行时：只有 `cq-dev-<language>.wasm.zst`，不提供旧 `cq-minimal` 兼容工件或路由。
- 前端：RPGJS 路由、播放器、编辑器与 `@rpgjs/*` 依赖不在 main；不要为旧链接保留隐藏兼容页。
- 旧文档已移 dev 或压缩进本 skill；main 不再维护历史状态文档。

## 11. 文档索引

main 保留 6 份根文档：

- `docs/编程学习系统设计书.md`：唯一事实源；§0 是 main/dev 发布线策略，RPGJS 未来架构仍完整保留。
- `docs/按关挑战课程设计.md`：classic 格式、解锁状态机、attempt/completion、验收。
- `docs/管理面板.md`：管理面板操作、发号、账号、课程、审计、维护环境。
- `docs/管理面板API.md`：`/api/v1/admin` 契约、设置、课程与初始化。
- `docs/Container-Shell.md`：容器形态、工件、缓存、执行路径与边界。
- `docs/自由模式.md`：五语言自由练习、测试点与草稿。

公开文档在 `apps/docs/docs`（`guide/` 下的 start、setup、admin、accounts、classic、course-format、editor、learner、free、container、assets、limits、faq），英文在 `apps/docs/i18n/en/docusaurus-plugin-content-docs/current`。公开文档只描述 classic 产品，不包含 RPGJS 地图编辑器或课程格式。

已移 dev / 压缩的文档归档在 `/tmp/opencode/rpgjs-dev-tree/docs/`，清单见 `/tmp/opencode/rpgjs-dev-tree/MANIFEST-docs.md`。

## 12. 已删除历史文档的关键结论

- **Java 选型**：采用 live-codes/java 的 teavm-javac（Vsprocessing fork），全流程浏览器 Worker 内完成，约 7.4 MB；**CheerpJ 明确排除**（专有、禁自托管、强制 CDN）。编译器工件含 OpenJDK javac（GPLv2+CE），作为独立 vendored 工件携带许可，不并入 MIT；TeaVM classlib 非完整 JDK，出题标注可用 API。
- **Shell 选型**：container2wasm 为主选，`net=none` 实测 2.9–4.9 s 到提示符；v86 为备选（4.8–12.7 s），Portabox / JSLinux / LinuxOnTab 排除。c2w 工件约 59–214 MB，含 LGPL/GPL 组件，分发需保留许可声明。
- **性能**：Monaco 主 chunk 约 4 MB（gzip 约 1.03 MB）；Java 首次编译约 1–3 s；Shell 启动约 2 s。性能数字是特定机器历史实测，不作为功能测试断言。
- **安全**：鉴权是内容门禁不是 DRM；服务端不执行学生源码；sealed 无客户端读路由；SMTP 出站 25 被 Cloudflare 封禁；忘记密码统一返回 200 防枚举；一次性凭据只展示一次。
- **素材**：17 个 Kenney CC0 包，`assets/media-index.json` 是媒体事实源（约 3962 条）；media-id 不是 URL；缺许可拒绝校验/构建/发布；运行时不得热链。
- **加载过渡/Tip**：已实现统一进入过渡、进度与词条轮换；Tip 是单一词条池，遵循最短显示与去重；降低动态效果时禁用动画。相关行为已由前端守卫覆盖。
- **历史状态/TODO**：`任务状态.md`、`实现说明.md`、`TODOs.md` 的已完成条目不再单独维护；未完成能力（RPGJS 房间、M7 成就/统计/防作弊回放、JS/TS 智能提示等）以设计书里程碑为准。

## 13. 协作与提交

- 设计决策先改 `docs/编程学习系统设计书.md` 再动代码；classic 细节以 `docs/按关挑战课程设计.md` 为准。
- 不修改第三方技能或上游仓库；RPGJS / CanvasEngine / PixiJS / container2wasm 统一直接依赖，适配层写在主仓库。
- 判题/运行时改动必须附可复现的挑战、判题配置与预期结果。
- 提交署名 `Haruki Takehata <haruki-takehata@yang-qwq.top>`；`npm run db:reset` 只用于本地。
