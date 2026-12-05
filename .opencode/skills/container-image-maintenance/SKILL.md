---
name: 容器镜像与 c2w 维护
description: 维护 CodeQuest 五语言开发镜像、cq-inspector 静态 daemon、container2wasm 转换、runtime 清单与 R2 工件；用于重建镜像 wasm、排查 c2w 启动/DHCP/Inspector 问题
---

# 容器镜像与 c2w 维护

本 skill 只覆盖容器镜像与 c2w 工件链。学习端、判题器和课程格式仍见 `codequest-maintenance`。

所有命令在仓库根目录执行。

## 1. 相关文件

```text
scripts/build-language-container.mjs     # 五语言镜像构建入口
scripts/containers/config.mjs            # 镜像名、语言列表、包与冒烟命令
scripts/containers/Containerfile.*       # 五个 Alpine 镜像
scripts/containers/build-c2w.mjs         # c2w 转换 + runtime 清单
scripts/containers/Containerfile.c2w     # c2w 转换模板
scripts/containers/c2w-podman-shim       # c2w 调用 Podman 的适配
scripts/containers/inspector/            # cq-inspector Go daemon
scripts/build-inspector-daemon.mjs       # 构建 daemon + Web gzip 资源
scripts/c2w-browser-assets.mjs           # Worker 改写、缓存、下载进度
scripts/patch-c2w-workers.mjs            # 构建后修补 Vite 产物
runtime/                                 # 生成的 wasm.zst 与清单（不入库）
apps/web/public/container-environments.json
```

## 2. 标准重建流程

```bash
# 1) 构建 cq-inspector 静态二进制，并生成 Web gzip 资源
npm run inspector:build

# 2) 重建五个语言镜像（不带冒烟）
node scripts/build-language-container.mjs all --no-test

# 3) 转换五语言 wasm
node scripts/containers/build-c2w.mjs all --no-build

# 4) 构建前端并修补 c2w Worker
npm run build:web

# 5) 本地 R2 上传与路由验收
npm run runtime:upload
# 另一个终端保持 npm run dev
C2W_BROWSER=/usr/bin/microsoft-edge node scripts/test-r2-runtime.mjs
```

需要完整冒烟时：

```bash
npm run container -- all --test
npm run container:test
```

只重建单个语言：

```bash
node scripts/build-language-container.mjs shell --no-test
node scripts/containers/build-c2w.mjs shell --no-build
```

## 3. 镜像约定

- 基础镜像：Alpine 3.22，从 `docker.1ms.run/library/alpine:3.22` 拉取后 tag 为 `docker.io/library/alpine:3.22`。
- apk 源：清华镜像。
- 五个镜像统一包含 git/vim/nano：
  - `cq-dev-shell:cn`
  - `cq-dev-cpp:cn`
  - `cq-dev-java:cn`
  - `cq-dev-python:cn`
  - `cq-dev-javascript:cn`
- 内容裁剪仅限 doc/help/桌面库；必须保留 Vim `syntax`/`autoload`/`ftplugin`/`indent`/`colors`
  与编译器/构建工具链。`container:test` 会检查语法高亮和裁剪结果。
- 每个 `Containerfile.*` 必须在 `USER student` 之前：

```dockerfile
COPY inspector/cq-inspector-linux-amd64 /opt/cq-inspector/bin/cq-inspector
RUN chmod 755 /opt/cq-inspector/bin/cq-inspector
```

- daemon 路径固定为 `/opt/cq-inspector/bin/cq-inspector`。
- 运行时优先启动镜像内 daemon；镜像没有时再走虚拟网下载，最后才回退 BusyBox shell agent。

## 4. cq-inspector 约定

- 源码：`scripts/containers/inspector/main.go`。
- 构建：`npm run inspector:build`，使用 `golang:1.26-bookworm`，`CGO_ENABLED=0` 静态编译。
- 产物：
  - `scripts/containers/inspector/cq-inspector-linux-amd64`（仅用于构建镜像，已 gitignore）
  - 镜像打包完成后删除该二进制，仓库只保留 `main.go` / `go.mod` / `README.md`
- 环境变量：
  - `CQ_INSPECTOR_TOKEN`：必填
  - `CQ_INSPECTOR_PORT`：默认 `8123`
  - `CQ_INSPECTOR_ROOTS`：默认 `/workspace:/tmp:/home/student:/opt/cq-inspector`
- 只监听虚拟 NIC；不桥接外网；不向 stdout/stderr 输出访问日志。
- `exec` 使用 `/bin/sh -c`，带超时、输出上限和进程组回收。
- 健康接口：`GET /v1/health`。
- 旧兼容接口：`/cgi-bin/inspector?action=...`。

### Inspector 内部 API 与网络通道

- 通道只走浏览器内虚拟网：TAP + DHCP，宿主地址 `10.0.2.2`，**不桥接外网、不做 NAT、没有公网 DNS**。它只用于课程离线包仓库与 Inspector，不是公网出口。
- 认证：每次会话随机 token，通过 `Authorization: Bearer <token>` 传递；健康检查成功后才标记 inspector ready。
- 能力：`health`、`processes`、`ports`、`stat`、`list`、`read`、`exec`、`import`、`export`，以及声明式 runtimeChecks。
- 运行时检查类型：`file-exists`、`file-contains`、`file-sha256`、`port-listening`（tcp/udp）、`process-match`；`checkGoals` 必须串行，BusyBox `nc` 回退同时只可靠处理一个连接。
- classic `c2wMode`：课程级开关，挑战级 `c2w.command` / `c2w.runtimeChecks`；终端与判题共用同一容器。最终 `passed = 所有 stdio testcase 通过 && 所有 required runtimeChecks 通过`，runtimeChecks 不替代 stdio 判题。
- 文件 import/export 与 shell exec 只供内部 runtime-shell / judge 适配使用；不挂 `window`、不暴露 HTTP 管理端点给学生、不开 xterm 通道。
- 安全边界：路径规范化并拒绝逃逸、请求超时、stdout/stderr/文件大小上限、目录条目上限、并发上限；审计记录调用方/动作/耗时/退出码，不记录 token 与完整敏感内容。
- 默认仍禁网：`openContainerSession({ inspector: true })` 才传 `__CQ_NETWORK__=1`；`openAutomatedContainerSession()` 固定 `network=false`。不要为普通 Shell/自由模式默认打开网络。

## 5. c2w / Worker 关键不变量

- 当前 c2w：`v0.8.5`，通过 `gh-proxy.org` 下载并按脚本内 SHA-256 校验。
- 转换使用 Podman + `c2w-podman-shim`；失败时脚本会重试，复用 Podman 缓存。
- 默认禁网：`patchC2wWorkerSource()` 把固定的 `--net` 改为：

```js
this.#e.env.__CQ_NETWORK__ === "1"
```

  `openContainerSession({ inspector: true })` 才会传 `__CQ_NETWORK__=1`。
- 不要恢复无条件 `--net`：guest 会等待没有对端的 DHCP。
- c2w entrypoint 参数有约 1 KiB 限制。**不要把大脚本/文件塞进 entrypoint 命令**，会出现：

```text
too many write (1025 > 1024)
failed to prepare entrypoint info
```

  大文件必须通过虚拟网、`presetFiles` 或镜像内置提供。
- Inspector agent/daemon 启动顺序：
  1. 镜像内 `/opt/cq-inspector/bin/cq-inspector`
  2. 虚拟网下载 daemon gzip（测试端口 9001）
  3. BusyBox `nc` shell agent 回退（测试端口 9000）
- `checkGoals` 必须串行；BusyBox `nc -e` 同时只可靠处理一个连接。
- `runtime/cq-dev-*.wasm.zst` 是 zstd 原始字节；R2 路由返回时：
  - `Content-Type: application/wasm`
  - 不设置 `Content-Encoding`
  - 保持 COOP/COEP/CORP
- `build-c2w.mjs` 会同步更新两个清单：
  - `runtime/container-environments.json`
  - `apps/web/public/container-environments.json`

## 6. 验收

构建后先做镜像内 daemon 冒烟：

```bash
podman run --rm --network none --entrypoint /bin/sh cq-dev-shell:cn -c '
  CQ_INSPECTOR_TOKEN=test CQ_INSPECTOR_PORT=8123 /opt/cq-inspector/bin/cq-inspector &
  sleep 1
  wget -qO- --header="Authorization: Bearer test" http://127.0.0.1:8123/v1/health
  kill %1
'
```

真实 c2w + Inspector：

```bash
C2W_BROWSER=/usr/bin/microsoft-edge \
  node scripts/test-container-inspector.mjs /tmp/opencode/cq-dev-shell.wasm
```

classic c2w 学习端：

```bash
C2W_BROWSER=/usr/bin/microsoft-edge \
  node scripts/test-classic-c2w.mjs /tmp/opencode/cq-dev-shell.wasm
```

五语言工具链：

```bash
node scripts/test-c2w-environment.mjs shell  /tmp/opencode/cq-dev-shell.wasm
node scripts/test-c2w-environment.mjs cpp    /tmp/opencode/cq-dev-cpp.wasm
node scripts/test-c2w-environment.mjs java   /tmp/opencode/cq-dev-java.wasm
node scripts/test-c2w-environment.mjs python /tmp/opencode/cq-dev-python.wasm
node scripts/test-c2w-environment.mjs javascript /tmp/opencode/cq-dev-javascript.wasm
```

前端与全量回归：

```bash
npm run typecheck
npm test
npm run build
npm run verify:build
```

## 7. 常见故障

| 现象 | 原因 | 处理 |
|---|---|---|
| `too many write (1025 > 1024)` | entrypoint 命令太长 | 不要把文件内容或大脚本塞进启动命令；走虚拟网或镜像 |
| 容器无输出、无 DHCP lease | Worker 没有启用 `__CQ_NETWORK__`，或 guest 等 DHCP | 检查构建后 vm-worker 是否含 `__CQ_NETWORK__`；确认 inspector 路径传了网络开关 |
| `inspector connect timed out` | daemon 未启动 / 端口未监听 / health 未就绪 | 先查 `/opt/cq-inspector/bin/cq-inspector` 与 `CQ_INSPECTOR_TOKEN`；确认 health 成功后才标记 ready |
| `checkGoals` 偶发 false | BusyBox `nc -e` 并发丢连接 | 串行 check；优先使用 daemon |
| c2w 转换失败 | Podman 缓存、网络或 Dockerfile 变化 | 按日志重试；必要时 `--no-cache` 重建镜像，再 `build-c2w --no-build` |
| 浏览器 404 `/runtime/cq-dev-*.wasm` | 未上传 R2 或清单未更新 | `npm run runtime:upload`；检查两个 manifest |
| 终端启动后 resize 失效 | WASI c2w 无 PTY resize | 启动前只测量一次 `cols/rows`；不要恢复动态 fit |

## 8. 提交边界

- `scripts/containers/inspector/cq-inspector-linux-amd64` 是本地构建产物，已 gitignore。
- daemon 二进制只在镜像构建时临时存在；镜像包含 `/opt/cq-inspector/bin/cq-inspector` 后，运行时不再下载 Web 资源。
- `runtime/*.wasm*` 不入库，通过 R2 分发。
- 不 patch `node_modules`；container2wasm 上游变更走依赖/适配层。
