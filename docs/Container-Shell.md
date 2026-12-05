# Container Shell 模式（真实容器终端）

> 用户 2026-11-25 要求：直接对接 rootfs 内容，尽可能拟真，不做额外处理。
> 2026-11-26 已按要求重新启用课程列表入口，默认禁网。
> 本模式按语言运行 Alpine 开发镜像经 container2wasm 转换出的 wasm，xterm.js 只做字节级终端仿真。

## 形态

课程列表页「⚡ 自由模式」旁的独立入口 **Container Shell**（`/container`）进入全屏终端，支持刷新深链接与浏览器前进/后退；未登录访问会先到 `/login`，登录成功后返回 `/container`：

- 顶栏提供 Shell / C/C++ / Java / Python / JavaScript 环境选择器，切换后重启容器。
- 顶栏显示当前镜像与「重启容器」「返回课程列表」。
- xterm.js 把完整键盘字节流（Tab、方向键、Ctrl+C、vi 控制序列）原样写入容器 stdin。
- 容器 TTY 尺寸只在启动前测量一次：xterm 完成字体与布局适配后，把 `cols/rows` 写入容器初始化脚本的 `stty rows ... cols ...`，同时导出 `COLUMNS/LINES`；网格随后固定，确保 `stty size` 与终端元素一致。
- 容器 stdout/stderr 字节流原样写回 xterm；不伪造提示符、不本地行编辑、不拦截命令。
- `vi` 来自镜像内的真实 busybox，不再由前端 Monaco 编辑器代替。

## 镜像与产物

- `scripts/build-language-container.mjs`：统一选择器；`scripts/containers/` 下五个独立脚本与
  Alpine 3.22 Containerfile 构建 `cq-dev-<language>:cn`，全部包含 git/vim/nano。
- `scripts/containers/build-c2w.mjs`：调用 c2w v0.8.5 转换并生成
  `runtime/cq-dev-<language>.wasm.zst` 与 `apps/web/public/container-environments.json`。
- 构建机需要 `zstd` CLI（实测 1.6.0）。压缩必须从 raw `.wasm` 文件输入并执行
  `zstd -T0 --ultra -22 --long=26`，再用 `zstd -t` 校验；不要经 stdin/pipe，否则浏览器端 `fzstd`
  解压会慢 40–50 倍。窗口必须限制在 `--long=26`（64 MiB）：`fzstd 0.1.1` 对 27/31 会静默解出错字节。
- 当前五种工件均已生成并通过 zstd/SHA-256 校验；上传 R2 后即可供线上路由读取：

| 环境 | zstd 字节 | SHA-256 |
|---|---:|---|
| Shell | 32,724,747 | `c51488bb7c4a6707a76b623c7307ce67a5935c24b895056792c87c742847052e` |
| C/C++ | 101,823,164 | `3111722e88f56496ade9582d188548f108bf0b8780e17baabaceefc2555654fc` |
| Java | 163,198,825 | `f874893ccc11002dd8d7d9c3e798ae0fe24f025136249b0f55e8c41ac4d7d0ac` |
| Python | 107,050,242 | `2e8ac19dfdd2fc3cacdde4477347cc75fc2326b938abe2788c33eda360b73f4c` |
| JavaScript | 51,860,566 | `21711b55d60cb20905b1cbd893384b8b7451011eef88886d80205f85ad6f40ab` |

- 运行时统一使用 `cq-dev-<language>.wasm.zst`，不再提供旧 `cq-minimal` 兼容工件或路由。
  工件超过 Workers Assets 单文件 25MiB 上限，因此存 R2，由 `GET /runtime/cq-dev-<language>.wasm`
  返回 zstd 原始字节。路由不主动设置 `Content-Encoding`，VM Worker 也不依赖该头，而是按 zstd magic
  识别；浏览器支持原生 `DecompressionStream("zstd")` 时走流式解压，否则回退 `fzstd`，解压后再交给
  `WebAssembly.instantiateStreaming`，避免浏览器自动解压导致 SHA 与缓存表示不一致。
- 上传：`npm run runtime:upload`（本地 R2）/ `npm run runtime:upload:remote`（线上 R2）。上传命令只设置
  `application/wasm` MIME，不写 R2 `Content-Encoding` 元数据，确保浏览器收到的压缩表示可被稳定校验。
- 跨源隔离头（`apps/web/public/_headers` + vite + R2 路由）提供 SharedArrayBuffer，满足 c2w 运行时要求。
- 镜像内容裁剪仅限 doc/help/桌面库，必须保留 Vim 语法高亮与开发工具链；c2w 基础系统/内核裁剪、
  native/wizer 与 zstd 最终打包的实测分析见 [Container-镜像优化分析](./Container-镜像优化分析.md)。

## 执行路径

```ts
const session = await openContainerSession({}, {
  wasmUrl: `/runtime/cq-dev-${environment}.wasm?env=${environment}&bytes=${compressedBytes}&v=${sha256.slice(0, 12)}&sha256=${sha256}`,
  requestId: environment,
});
session.stdio.stdin.getWriter() ← xterm.onData / onBinary 原始字节
session.stdio.stdout/stderr     → xterm.write
session.close(stdinWriter, { stdout, stderr }) → 退出 guest、取消 reader/writer
```

## 本地工件缓存

- 所有 Shell 入口（独立终端、课程探索、自动判题、自由模式）统一从 `container-environments.json`
  补充完整 `sha256` 与压缩 `bytes`；清单请求在页面内共享一次。
- VM Worker 在 zstd 解压前读取原始压缩字节，按工件路径写入 Cache API 的
  `codequest-c2w-runtime-v2`。`requestId`、进度参数与版本查询参数不进入缓存键。
- 每次命中缓存都会重新计算 SHA-256 并校验字节数；不一致时删除旧条目、重新下载。网络响应
  也必须通过完整 SHA-256 校验后才写入缓存，校验失败不会启动容器。
- Web Locks 按工件路径合并多个 VM Worker 的首次下载，避免快速重置或严格模式重放产生重复费用。
- Cache API 不可用、缓存读取失败或配额不足时降级为网络下载；Service Worker 更新会保留该缓存。
- `/runtime/*` 支持 `Range` / `If-Range`；未完成的工件按 1 MiB 分块持久化到 IndexedDB，下一次启动从
  `Content-Range` 偏移继续，完成后校验 SHA-256 再写入 Cache API。

## 启动进度

- 页面左下角显示固定半透明进度组件。
- vm-worker 流式读取 WASM 时，通过 `BroadcastChannel("codequest-c2w-progress")` 上报
  `loaded / total`；总大小优先来自环境清单的 `bytes` 查询参数，缺少时回退到构建时注入的 Shell 工件大小。
- 下载阶段显示百分比与 MiB；传输完成后切换为不确定滚动条，表示 Bochs / runc / shell 启动中。
- 无输出超时只在下载完成后开始计时；下载阶段按进度消息重置 120 秒停滞计时，镜像传输超过 30 秒不会误报启动超时。
- 收到首个 stdout 或容器退出后隐藏；下载失败时显示错误摘要。

## 边界与已知问题

- c2w 采用 Bochs 全系统模拟；禁网 + 正确 worker/entrypoint 下，Firefox/Edge 实测约 2 秒输出。
  旧版“数分钟无响应”来自 worker 加载失败与未接通 DHCP，不是 Bochs 固有启动时间。
- `@webvirt/c2w@0.1.0` 默认传 `--net socket`；当前构建脚本会移除该参数。若以后需要外网，
  必须先实现 `container.net` 对端（如 `c2w-net-proxy`），不能直接恢复网络参数。
- 需要浏览器支持 SharedArrayBuffer 与 WasmGC 能力（取决于 c2w 产物）。
- 课程内 Shell 探索终端与脚本判题统一使用 container2wasm 常驻容器；进入即启动、运行复用、手动重置、退出时发送 Ctrl-C/exit 并取消流。
- `@webvirt/c2w@0.1.0` 没有暴露 VM/ring Worker 的 `terminate()`；当前关闭路径有 750ms 优雅退出上限并释放锁定的 reader/writer，但强制 Worker 回收仍需上游 fork 配合，不能把浏览器 GC 当作销毁保证。
- 当前工件是纯 WASI 构建，没有 Emscripten 的 `__syscall_ioctl` 钩子，c2w 也不提供 PTY resize 通道；因此容器尺寸无法在会话运行中随浏览器窗口改变。窗口缩放后网格保持不变，宿主允许滚动查看；需要新尺寸时重启容器。
- 自动 Shell 判题已串行化，每次运行使用独立临时目录、FIFO 流式 1 MiB 上限、独立超时标记。c2w 只有 Shell/终端接口，因此 `file-exists` / `command-stdout` 必须编译为 shell 探针并判定 stdout/stderr/exitCode，不读取结构化容器状态。探索关仍使用关闭终端后的令牌门。

## 验证

- `tests/frontend/container-shell-assets.test.ts`：确认独立终端与课程终端都使用常驻 c2w 会话、
  `stdio.stdin`，无前端拦截逻辑；`tests/frontend/shell-container-session.test.ts` 验证生命周期与脚本协议。
- `tests/frontend/c2w-worker-bundle.test.ts`：验证 worker 进度上报、总大小注入、缓存包装顺序与禁网 patch。
- `tests/frontend/c2w-runtime-cache.test.ts`：验证冷/热缓存、损坏缓存重下、SHA/字节数不符拒绝加载、配额降级与跨 Worker 下载锁。
- `tests/backend/runtime-assets.test.ts`：验证 R2 路由头部与 `Content-Length`。
- 真实 Edge + 生产 worker：Shell zstd 工件完成 `downloading → starting` 切换；
  `test-terminal-vim` 通过 zstd 工件完成 `stty size`、DECRQM、真实 vim 编辑，页面无异常。
- `test-container-selector` 通过 zstd 的 Shell 与 JavaScript 工件完成首屏、语言切换与同环境缓存复用，
  服务端每个环境只请求一次。
- 五个 `.wasm.zst` 均用 `fzstd 0.1.1` 解压并与 `zstd -d` 输出逐字节比对，全部一致。
- `npm run container:test`：五个 Alpine 语言镜像真实编译/运行，并检查 git/vim/nano、语法高亮与保留工具链；Shell 额外检查 procps/iproute2。
- 真实 `wrangler dev`：`GET /runtime/cq-dev-<language>.wasm` 返回 200 + WASM MIME + 跨源隔离头，响应体为 zstd 原始字节；`node scripts/test-r2-runtime.mjs` 在 Edge 中校验 zstd magic、字节数/SHA-256 与清单一致，并用 `fzstd` 解压后得到 WASM magic。
- `node scripts/test-shell-container.mjs /tmp/opencode/cq-dev-shell.wasm /opt/microsoft/msedge/msedge`：真实浏览器验证预设文件、会话持久、重置、stdin、交互终端、stderr/非零退出、动态 goals、超时后恢复、后台输出隔离与 1 MiB 输出上限；三次会话共用一次工件请求。
- `node scripts/test-c2w-environment.mjs <lang> /tmp/opencode/cq-dev-<lang>.wasm`：五种语言均通过 Edge 冒烟；Java 的 `javac/java` 步骤明显慢于 Shell 启动。
- `node scripts/test-container-selector.mjs`：真实 Edge 验证五种选项全部启用、首次请求新 Shell 工件、切换 JavaScript 后请求对应工件并恢复提示符，且不请求 legacy 工件；同环境重启后服务端请求次数仍为 1。
- `apps/web` 直接固定 `@xterm/xterm@5.5.0`：避免 6.0.0 的 `requestMode` 被当前 Vite/esbuild 压缩成未定义变量。`C2W_BROWSER=/opt/microsoft/msedge/msedge npm run test:terminal-vim` 已在生产构建中验证 `stty size` 与 xterm 网格一致、DECRQM 响应、真实 vim 新建/插入/保存退出/读回，且无页面异常。
- `npm run typecheck` / `npm run build` 通过。
