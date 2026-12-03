# 补充设计：Container Net 静默检查与 Inspector

> 日期：2026-12-02｜状态：**部分实现（MVP 已落地，五语言矩阵与部分能力待补）**｜关联：`docs/Container-Shell.md`、`docs/编程学习系统设计书.md` §5.5/§6.2、`docs/能力矩阵-文件系统与网络.md`、`packages/runtime-shell/src/container-runtime.ts`
>
> 本文定义 c2w 容器的内部虚拟网络侧通道（`container.net`）方案，用于静默容器信息检查、网络侧 shell 执行与文件 import/export。本文是设计决策记录；实现前需按本文更新设计书/实现说明，并遵守 AGENTS.md 边界。

## 0. 当前实现状态（2026-12-02）

已落地：

- `ContainerNetworkBridge`：`tcpip` + `@tcpip/dhcp` 浏览器内虚拟网、TAP、DHCP 与 c2w 以太网帧桥接。
- `ContainerInspectorClient`：health/processes/ports/stat/list/read/exec/import/export 与声明式 runtimeChecks。
- 已实现静态 Go daemon `scripts/containers/inspector/main.go`，镜像构建时烘焙到 `/opt/cq-inspector/bin/cq-inspector`；运行时优先启动镜像内 daemon，不再从 Web 资源下载，旧镜像可用 BusyBox `nc` shell agent 回退。每次会话随机 token，健康检查通过后才标记 inspector ready。
- `openContainerSession({ inspector: true })` 在终端同会话内启动 inspector，不干扰 xterm；默认 `network` 关闭，`__CQ_NETWORK__` 按会话启用 c2w `--net`。
- classic `c2wMode`：课程级开关、挑战级 `c2w.command/runtimeChecks`、学员端终端替换编辑器、stdio + runtimeChecks 组合判定与服务端 attempt 校验。
- 浏览器验收：`scripts/test-container-inspector.mjs`、`scripts/test-classic-c2w.mjs`；shell/cpp/java/python/javascript 五个现有 runtime 均已跑通 inspector 冒烟。
- 文件 import/export 已实现并通过浏览器验收。

待补：

- 五语言镜像已烘焙 `cq-inspector`；当前仍保留 shell agent 作为旧镜像回退，待所有已发布 wasm 更新后可删除。
- inspect 的结构化进程/端口详情（ppid、state、pid/command）继续补齐；daemon 已提供 ppid/state。
- UDP 监听已支持基本 `/proc/net/udp` 解析，但尚未做完整端口矩阵回归。
- 更严格的 token/审计/路径白名单与资源配额。
- 技能文档与镜像构建流程的最终同步。

## 1. 背景

当前容器能力分两类通道：

- **交互终端**：xterm.js 通过 `stdio` 连接 c2w 容器，用户可见。
- **自动判题/检查**：`openAutomatedContainerSession()` 通过 stdin 写入 shell 脚本，从 stdout/stderr 标记回收结果；`file-exists` / `command-stdout` goal 由 `buildContainerGoalCheckScript()` 生成 shell 探针并解析 stdout 标记。

现状问题：

1. 运行时 goal 检查与脚本执行共用 stdio 协议，会干扰会话输出流，也不适合作为未来 AI/工具的稳定接口。
2. `container2wasm` 只有终端/stdio 表面；宿主没有进程、文件系统、端口的结构化 introspection API。
3. `@webvirt/c2w@0.1.0` 已暴露 `NetworkInterface`（原始 L2 帧），但 CodeQuest 当前默认移除 `--net socket`，不使用 `container.net`。

## 2. 已确认决策

| 决策 | 结论 |
|---|---|
| 改造范围 | 全套改造：容器信息检查迁移到 net 侧通道，不再干扰用户 xterm 窗口 |
| 兼容性 | **不做兼容**。`command-stdout` 任意 shell 探针不保留兼容路径；其他会话正在移除嵌入 shell 教程，本方案不修改课程内容 |
| Agent 形态 | 优先静态二进制 `cq-inspector`，跨五语言镜像一致部署 |
| 网络范围 | 仅浏览器内虚拟网络；不桥接外网、不接 WebSocket delegate、不暴露真实主机端口 |
| 可见性 | 对学生尽量不可见；不出现在学生 UI；作为自动判题探针；预留未来 AI 接口 |
| 新增能力 | 同时设计网络侧 shell 接口与文件 import/export 接口 |
| 判题基线 | **OI stdio 测试用例与 inspector 运行时检查共同判定**：同一挑战可同时要求 stdout/exitCode 满足测试用例，以及端口/进程/文件等运行时条件。例如必须同时满足「控制台出现 `200 OK`」与「8080 端口 listen」。最终 `passed` 要求两类条件全部满足，inspector 不是 stdio 判题的旁路辅助。 |

## 3. 非目标

- 不提供真实外网、原始 TCP/UDP socket、LAN 服务暴露或通用 NAT。
- 不把 inspector/shell/import/export 暴露为学生可见 UI 或学生可调用公共 API。
- 不承诺 agent 在 Linux 容器内绝对隐身；只能做到学生常规界面不可见、不中断 xterm。
- 不修改 container2wasm 上游；适配在主仓库完成。
- 不在本设计中实现 AI 功能，只预留内部 TS 接口。

## 4. 总体架构

```text
Workbench / Judge / Preview Runtime / Future AI Bridge
                    │
                    │ internal TS API (no stdio)
                    ▼
          ContainerInspectorClient
          - inspect: health/processes/ports/fs
          - exec:    network-side shell exec
          - files:   import/export
          - goals:   declarative goal evaluation
                    │
                    ▼
        Browser Virtual Network Stack
        (userspace TCP/IP, internal-only, no NAT)
                    │ raw Ethernet frames
                    ▼
        @webvirt/c2w NetworkInterface
                    │
                    ▼
              guest virtual NIC
                    │
                    ▼
        cq-inspector (static binary, background)
        bind: internal virtual addr + random/fixed internal port
        auth: per-session token
                    │
                    ▼
            /proc, fs, ss/netstat, exec, tar/file IO
```

关键原则：

- **stdio 仅用于 xterm/现有运行协议需要的场景**；检查、内部 exec、文件传输走 net。
- **网络只在浏览器内闭环**；虚拟栈不实现外网路由。
- **agent 是受控内部服务**；不是学生 shell，也不是通用远程管理面。

## 5. 现状与改造点

### 5.1 现状证据

- `packages/runtime-shell/src/container-runtime.ts`
  - `createC2wContainer()` 只传 `wasmUrl/entrypoint/command/env/onExit`，不传 `net`。
  - `openContainerSession()` 只返回 `stdio` 和 `close`。
  - `openAutomatedContainerSession()` 通过 stdin/stdout 标记协议执行脚本。
  - `buildContainerGoalCheckScript()/parseContainerGoalChecks()` 通过 shell 探针检查 `file-exists` 和 `command-stdout`。
- `scripts/c2w-browser-assets.mjs`
  - `patchC2wWorkerSource()` 默认移除 `--net","socket"` 和 mac 参数。
- `docs/Container-Shell.md`
  - 明确默认禁网；恢复外网前必须先实现 `container.net/c2w-net-proxy`。
- `packages/judge/src/types.ts`
  - `GoalCheck` 当前包含 `file-exists` 与 `command-stdout`；`GoalContext.runtimeGoalResults` 为 stdio 探针结果。

### 5.2 主要改造文件（预计）

| 区域 | 文件 | 改造 |
|---|---|---|
| runtime-shell | `packages/runtime-shell/src/container-runtime.ts` | net-enabled session、inspector 生命周期、关闭回收 |
| runtime-shell | `packages/runtime-shell/src/container-net.ts`（新） | NetworkInterface <-> 浏览器虚拟网络栈 |
| runtime-shell | `packages/runtime-shell/src/container-inspector-client.ts`（新） | inspect/exec/import/export/goals 客户端 |
| runtime-shell | `packages/runtime-shell/src/container-inspector-protocol.ts`（新） | schema、错误码、类型 |
| c2w patch | `scripts/c2w-browser-assets.mjs`、`scripts/patch-c2w-workers.mjs` | net 参数可控启用，默认仍禁网 |
| 镜像/工件 | `scripts/containers/*`、`runtime/container-environments.json`、`apps/web/public/container-environments.json` | 安装 `cq-inspector`，更新工件 hash/bytes |
| judge | `packages/judge/src/types.ts`、`packages/judge/src/goals.ts` | GoalCheck schema 重构为声明式 inspector checks；classic c2w 组合 stdio 用例与 runtimeChecks |
| web/editor | `apps/web/src/components/Workbench.tsx`、`FreeMode.tsx`、`apps/editor/src/classic/preview-runtime.ts` | 改用 inspector；移除 stdio goal probe |
| 文档 | `docs/Container-Shell.md`、`docs/实现说明.md`、本文件 | 设计/实现状态同步 |

## 6. Guest Agent 设计

### 6.1 二进制与部署

- 名称建议：`cq-inspector`。
- 形态：静态二进制，优先 amd64 Linux；构建产物纳入五个 `cq-dev-*` 镜像。
- 路径建议：`/opt/cq-inspector/bin/cq-inspector`，不加入学生常用 PATH；配置文件/令牌文件放受限路径。
- 启动：容器初始化后后台启动；健康检查通过后才暴露 inspector client。失败时给出内部错误，不回退到污染 xterm 的探针。

### 6.2 监听与认证

- 绑定内部虚拟网络地址；不监听 `0.0.0.0` 对应真实主机能力（浏览器内无真实主机端口）。
- 每会话随机端口或随机 token；浏览器侧通过内存持有 token，请求头携带 `Authorization: Bearer <token>`。
- 禁止无 token 访问；日志不记录 token、文件内容全文或敏感环境变量。

### 6.3 隐身策略（尽力而为）

- 不在 xterm stdout/stderr 输出启动日志。
- 进程名、路径、启动参数尽量低特征。
- 学生 UI 不展示 inspector 状态。
- 文档明确：高级用户仍可能通过 `/proc`、`ps`、文件系统发现 agent，这是 Linux 容器现实边界，非绝对隐身。

## 7. Inspector API

所有接口走内部虚拟网络，不走 stdin/stdout。MVP 建议使用 HTTP/JSON；如栈选型受限，可降级为长度前缀 JSON over TCP，但保持同一 TS 客户端接口。

### 7.1 Inspect

```http
GET /v1/health
GET /v1/processes
GET /v1/ports
GET /v1/fs/stat?path=/workspace/main.cpp
GET /v1/fs/list?path=/workspace&limit=200
GET /v1/fs/read?path=/workspace/main.cpp&maxBytes=65536
```

建议响应：

```ts
interface ProcessInfo {
  pid: number;
  ppid?: number;
  command: string;
  state?: string;
}

interface PortInfo {
  protocol: "tcp" | "udp";
  address: string;
  port: number;
  state?: "listen" | "established" | string;
  pid?: number;
  command?: string;
}

interface FsStat {
  path: string;
  exists: boolean;
  kind?: "file" | "dir" | "symlink" | "other";
  size?: number;
  mode?: string;
  mtimeMs?: number;
}
```

### 7.2 Network-side Shell Exec

用于 judge、内部工具、未来 AI。**不是**用户 xterm，也不是 goal 的声明式替身。

```http
POST /v1/shell/exec
```

```ts
interface ShellExecRequest {
  cmd: string[];              // 优先 argv 形式；若支持 shell 字符串需明确开关
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  timeoutMs: number;
  maxStdoutBytes: number;
  maxStderrBytes: number;
}

interface ShellExecResponse {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
}
```

约束：

- 非交互 exec；不附着 PTY，不写入 xterm。
- 默认内部调用方可用；学生 UI 不暴露。
- 有超时、输出上限、并发上限、审计字段（不记录敏感正文）。
- cwd/path/env 受白名单/规范化策略约束。

### 7.3 File Import/Export

```http
POST /v1/fs/import
POST /v1/fs/export
```

```ts
interface FsImportRequest {
  path: string;
  contentBase64: string;
  mode?: string;
  mkdirp?: boolean;
  overwrite?: boolean;
}

interface FsExportRequest {
  path: string;
  format?: "raw-base64" | "tar-base64";
  maxBytes: number;
}
```

约束：

- 路径规范化，禁止 `..` 逃逸、禁止写入未授权系统路径。
- 大小/条目数上限；tar 导出限制总大小。
- import 用于 presetFiles/fixture/AI 工件；export 用于判题取证/AI 读取/调试。

## 8. Goal Schema 迁移（无兼容）

### 8.1 原则

- **保留现有 OI stdio 测试用例判定**：stdin/stdout/exitCode 仍进入同一纯 TS judge。
- **新增 c2w 运行时检查作为最终判定的一部分**：运行时检查与 stdio 用例是 AND 关系，不是仅供 UI 提示的 goal。
- `goals` 仍只是过程引导，不改变最终 verdict；最终运行时条件放进挑战级的 `runtimeChecks`。
- 不保留 `command-stdout` goal 的 stdio 探针兼容路径。
- `file-exists` 可保留同名 kind，但判定后端改为 inspector。
- 新增声明式 checks，由 inspector 返回结构化信息后在 judge/runtime 侧判定。
- 需要控制台输出时使用 OI stdio 测试用例；需要端口/进程/文件状态时使用 inspector 运行时检查。

### 8.2 建议的 GoalCheck 变更

```ts
export type GoalCheck =
  | { kind: "source-regex"; pattern: string; flags?: string }
  | { kind: "source-not-regex"; pattern: string; flags?: string }
  | { kind: "output-contains"; value: string }
  | { kind: "output-regex"; pattern: string; flags?: string }
  | { kind: "exit-code"; value: number }
  | { kind: "file-exists"; path: string }                 // inspector-backed
  | { kind: "file-contains"; path: string; value: string }
  | { kind: "file-sha256"; path: string; sha256: string }
  | { kind: "port-listening"; port: number; protocol?: "tcp" | "udp" }
  | { kind: "process-match"; pattern: string; flags?: string }
  | { kind: "testcase"; all?: boolean; id?: string };
```

说明：

- 以上为建议集合，P0 冻结最终 schema。目标是覆盖原 `command-stdout` 的常见教学检查，同时避免任意命令探针。
- `GoalContext.runtimeGoalResults` 应替换为 `inspectorResults` 或更明确的结构化结果缓存，避免继续绑定 stdio 探针语义。
- 课程内容迁移由其他会话处理；本方案不提供兼容层。

### 8.3 组合判定

classic c2w 挑战可以同时声明 stdio 测试用例与 inspector 运行时检查。两者都进入最终 verdict：

```ts
interface ClassicChallengeRuntime {
  /** 每个测试用例通过 inspector /v1/shell/exec 执行时的 argv。P0 冻结字段名。 */
  command?: string[];
  cwd?: string;
  /** 最终运行时条件；与 testCases 全部通过才 passed。 */
  runtimeChecks?: Array<{
    id: string;
    name: string;
    check:
      | { kind: "file-exists"; path: string }
      | { kind: "file-contains"; path: string; value: string }
      | { kind: "file-sha256"; path: string; sha256: string }
      | { kind: "port-listening"; port: number; protocol?: "tcp" | "udp" }
      | { kind: "process-match"; pattern: string; flags?: string };
  }>;
}
```

示例：同一挑战要求控制台返回 `200 OK`，且 8080 端口处于 listen：

```json
{
  "testCases": [
    {
      "id": "t_console",
      "name": "控制台返回 200 OK",
      "stdin": "",
      "expected": "200 OK\n",
      "mode": "eol",
      "visibility": "public"
    }
  ],
  "c2w": {
    "command": ["./run-check.sh"],
    "runtimeChecks": [
      {
        "id": "c_port",
        "name": "8080 端口开放",
        "check": { "kind": "port-listening", "port": 8080, "protocol": "tcp" }
      }
    ]
  }
}
```

判定顺序：

1. 通过 inspector `/v1/shell/exec` 按 `c2w.command` 为每个 testcase 注入 stdin，回收 stdout/stderr/exitCode。
2. 沿用现有 OI judge 判定所有 testcase。
3. 通过 inspector 的 `checkGoals()` / inspect 接口求值 `runtimeChecks`。
4. `passed = stdio 全部通过 && runtimeChecks 全部通过`；任一 required 运行时检查失败都不能解锁。
5. `score` 继续由 testcase 权重计算；`runtimeChecks` 作为通过门槛，不把未通过的运行时条件伪装成测试用例 diff。
6. 客户端只上报结构与裁剪后的结果；服务端校验 case/check ID 完整性、数量、大小与可见性。MVP 的信任边界与现有客户端上报 runs 一致，未来可信执行协议再统一加固。

## 9. TypeScript 内部接口（预留 AI）

```ts
export interface ContainerInspector {
  health(): Promise<InspectorHealth>;
  listProcesses(): Promise<ProcessInfo[]>;
  listPorts(): Promise<PortInfo[]>;
  stat(path: string): Promise<FsStat>;
  listDir(path: string, opts?: { limit?: number; cursor?: string }): Promise<FsListResult>;
  readFile(path: string, opts?: { maxBytes?: number }): Promise<FsReadResult>;
  importFile(req: FsImportRequest): Promise<void>;
  exportFile(req: FsExportRequest): Promise<FsExportResult>;
  exec(req: ShellExecRequest): Promise<ShellExecResponse>;
  checkGoals(goals: Goal[]): Promise<Record<string, boolean>>;
  close(): Promise<void>;
}
```

使用边界：

- 仅内部模块可获取：runtime-shell、judge 适配、未来 AI bridge。
- 不挂到 `window`、不暴露 HTTP 管理端点给学生、不开 xterm 通道。

## 10. 安全与资源限制

- **网络**：内部虚拟网络；无 NAT、无 DNS 外解析、无外网代理。
- **认证**：per-session token；仅内部虚拟地址可达。
- **授权**：inspect/exec/import/export 分能力开关；默认最小权限。
- **路径**：规范化、拒绝逃逸、可配置允许根；限制设备文件和超大读取。
- **资源**：请求超时、stdout/stderr/文件大小上限、目录条目上限、并发上限。
- **审计**：记录调用方、动作类型、耗时、退出码/错误码；不记录 token 和完整敏感内容。
- **供应链**：agent 源码/构建脚本纳入仓库；二进制构建可复现；镜像构建继续遵守现有容器脚本流程。

## 11. 分阶段实施

### P0 规格冻结
- 冻结 GoalCheck 新 schema 与 judge 行为。
- 冻结 classic c2w `runtimeChecks` schema，以及 `passed = stdio 全部通过 && runtimeChecks 全部通过` 的组合判定。
- 冻结 inspector API、错误码、鉴权、限制。
- 冻结“网络侧 shell exec”“goal check”与“最终运行时检查”的边界。

### P1 c2w net 可控启用
- 调整 worker patch，支持 internal net 开关。
- runtime-shell 建立 net stack bridge 与连通性 smoke。
- 默认禁网构建不回归。

### P2 静态 Agent
- 实现 `cq-inspector`，集成五语言镜像。
- 实现 health/processes/ports/fs stat/list/read。
- 加入会话启动、健康检查、关闭回收。

### P3 Shell Exec + Import/Export
- 实现 `/v1/shell/exec`、`/v1/fs/import`、`/v1/fs/export`。
- Workbench/FreeMode/editor preview 内部文件注入与取证迁移评估。

### P4 Goal 迁移与调用方改造
- judge schema 迁移；删除 stdio goal probe 依赖；保留 OI stdio testcase 判定。
- 为 classic c2w 接入 `runtimeChecks`，形成「stdio 用例 + inspector 运行时检查」组合 verdict。
- Workbench goal check 改用 inspector。
- 清理 `runtimeGoalResults` stdio 语义。

### P5 测试、文档、安全加固
- 单测：schema、路径规范化、超时、大小限制、token、关闭回收。
- 前端/浏览器：无 xterm 干扰、五镜像 smoke、net 默认关闭回归。
- 文档：Container-Shell、实现说明、技能/维护文档同步。

## 12. 验收标准

1. 启用 inspector 的会话中，进程/端口/文件检查、shell exec、import/export 不经过 stdin/stdout，不干扰用户 xterm。
2. `file-exists` 等声明式 goal 与 c2w `runtimeChecks` 由 inspector 判定；`command-stdout` 无兼容实现；最终 verdict 可同时包含 stdio 测试用例与 inspector 运行时检查。
3. agent 为静态二进制，五语言镜像可用；学生常规 UI 不可见。
4. 虚拟网络仅内部可达，默认禁网策略保持不变。
5. 内部 TS `ContainerInspector` 接口稳定，可被 judge 和未来 AI bridge 复用。

## 13. 风险

- **c2w net 启用副作用**：guest 启动、DHCP/路由、性能、资源释放需实测；必要时 feature flag。
- **command-stdout 移除影响**：无兼容，需与课程内容清理会话协调 schema 切换。
- **隐身边界**：不能承诺绝对隐藏；只能降低可见性并避免 UI/xterm 干扰。
- **shell exec 安全**：即使不暴露给学生，也是强能力接口；必须鉴权、限额、审计、内部调用边界。
- **TCP/IP 栈复杂度**：MVP 只实现 inspector 所需子集，避免通用网络栈膨胀。
- **关闭泄漏**：现有 c2w worker 无强制 terminate，net 栈和请求必须纳入统一回收。