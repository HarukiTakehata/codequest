# Container 镜像与 c2w 工件优化分析

> 日期：2026-12-05
> 范围：五个 `cq-dev-<language>:cn` 镜像、container2wasm 基础系统、最终 `runtime/cq-dev-*.wasm.zst` 打包。
> 本文是测量与方案分析，不是设计决策。落地前按 `AGENTS.md` 先更新 `docs/编程学习系统设计书.md`（尤其 §5.2.1）再改实现。
>
> 实施状态（2026-12-05）：已按“仅裁剪 doc/help/桌面库、保留语法高亮与开发工具链”的约束完成五个镜像精简；
> §2 为实施后的策略与实测，§2.7 记录未采纳的激进项；§4 的 zstd 打包已落地，§3 仍是待落地分析。

## 0. 单位与测量方法

- 本文中的 **MB 均为十进制**（1 MB = 1,000,000 字节）；镜像大小保留 Podman 的 MiB 表述时会单独标注。
- 语言镜像：直接读取 Podman 中五个含 `cq-inspector` 的最终 Alpine 镜像。
- 镜像内容：用 `du -x -k /`、`apk info -s`、`podman export | gzip -9` 测量。
- c2w 基线：使用仓库当前 `runtime/cq-dev-*.wasm.gz`。
- zstd：`zstd 1.6.0 --ultra -22 --long=26`；26 是 `fzstd 0.1.1` 可正确解码的上限。
- 浏览器验证：Playwright Chromium 1255；native/wizer 对比使用 `scripts/test-shell-container.mjs`。
- 所有体积收益都区分“实测”与“按 rootfs 压缩比例估算”。

## 1. 现状基线（裁剪前）

### 1.1 五个镜像与 c2w 工件（裁剪前）

| 镜像 | 镜像大小（Podman） | 当前 wasm.gz | 语言 rootfs gzip | 固定 VM 开销（约） |
|---|---:|---:|---:|---:|
| Shell | 69 MiB | 60.75 MB | 24.8 MB | 33 MB |
| JavaScript | 137 MiB | 84.91 MB | 48.8 MB | 32 MB |
| Python | 402 MiB | 178.66 MB | 142.7 MB | 28 MB |
| Java | 356 MiB | 216.93 MB | 180.5 MB | 27 MB |
| C++ | 408 MiB | 183.46 MB | 147.5 MB | 28 MB |

`wasm.gz ≈ 语言 rootfs gzip + c2w 固定 VM 开销`。固定开销主要来自：

- `boot.iso`（GRUB + bzImage）
- c2w 基础 rootfs（BusyBox、runc、init、tini、vmtouch）
- Bochs WASM 本体与 debug 段
- wizer 预启动快照

### 1.2 语言镜像里最大的内容（裁剪前）

| 镜像 | 主要大项 |
|---|---|
| Shell | Vim 文档/拼写约 14.3 MB；git 6.5 MB；Inspector 6.1 MB |
| JavaScript | Node 53 MiB；npm 6.8 MiB；Vim 28 MB；git 6.5 MB |
| Python | gcc 137 MiB；g++ 41 MiB；python3-dev 43 MiB；binutils 10 MiB；Vim 28 MB |
| Java | openjdk21-jre-headless 187 MiB；jmods 82 MiB；Vim 28 MB |
| C++ | gcc 137 MiB；g++ 41 MiB；cmake 51 MiB；gdb 11 MiB；Vim 28 MB |

## 2. 语言镜像裁剪（已实施）

> 2026-12-05 策略约束：内容裁剪只允许 **doc、help 与桌面库**；必须保留 Vim 语法高亮
> （`syntax/`、`autoload/`、`ftplugin/`、`indent/`、`colors/`）以及编译器/构建工具链。
> `jmods`、`ct.sym`、`lto-dump`、`ctest`、`cpack`、`build-base`、`python3-dev` 等均属于开发文件，不裁。

### 2.1 所有镜像：裁剪 Vim 文档

`vim-common` 中：

- `doc/`：10.6 MB；连同 `pack/dist/opt/*/doc` 插件文档一起删除
- `spell/`：3.6 MB（保留；不属于 doc/help，且不是语法高亮）
- `syntax/`：9.1 MB（保留）
- `autoload/`、`ftplugin/`、`indent/`、`colors/` 等运行时（保留）

每个镜像删除 doc 后，rootfs gzip 减少约 **3.1 MB**；五个镜像合计约 **15.5 MB**。

验收：五个镜像执行
`vim --clean -es -c 'syntax on' -c 'set syntax=cpp' -c 'if empty(hlget("Comment")) | cquit | endif' -c 'q'`
全部通过；`find /usr/share/vim -path '*/syntax/*.vim' | wc -l` 为 769–770。

### 2.2 Python：不裁剪构建工具链

`build-base`、`python3-dev` 保留。实测 `python3`、`pip` 正常，并可编译/导入一个最小 C 扩展。
原方案 `apk del build-base python3-dev` 可省约 99 MB rootfs gzip，但按策略不实施。

### 2.3 Java：只裁桌面库

删除 `openjdk21-jre` 的桌面 native 库：

- `libawt_xawt.so`、`libfontmanager.so`、`libjavajpeg.so`、`libjawt.so`
- `libjsound.so`、`liblcms.so`、`libsplashscreen.so`

以及只被这些库使用的 X11/音频/字体/图形依赖：`libX11`、`libXext`、`libXi`、`libXrender`、`libXtst`、
`libXau`、`libXdmcp`、`libxcb*`、`libasound`、`libfreetype`、`libgif`、`libjpeg`、`liblcms2`、
`libpng16`、`libbrotli*`、`libgraphite2`、`libharfbuzz`。

保留：

- `jmods`（84.8 MiB）
- `ct.sym`（10.2 MB）
- `lib/modules`、`lib/server`
- `javac`、`java`、`jlink`

验收：`javac --release 17`、`java -cp`、`jlink --version` 均正常；GUI/AWT 桌面能力不可用，符合裁剪范围。

rootfs gzip：**180.5 → 173.6 MB（-6.9 MB）**，其中 Vim doc 约 3.1 MB、桌面库约 3.8 MB。

### 2.4 C++：只裁 CMake Help

删除 `/usr/share/cmake/Help`（10.16 MB raw）。保留：

- `lto-dump`、`ctest`、`cpack`
- CMake 本体与 `Modules`
- GDB、静态库、LTO 运行时

验收：`cmake -S . -B build && cmake --build build`、`ctest --version`、`cpack --version`、
`lto-dump --version` 正常。`cmake --help-command` 因 Help 被裁而不可用，属于允许的 help 裁剪。

rootfs gzip：**147.5 → 143.6 MB（-3.9 MB）**，其中 Vim doc 约 3.1 MB、CMake Help 约 0.8 MB。

### 2.5 Shell / JavaScript：只裁 Vim 文档

- Shell：rootfs gzip **24.8 → 21.7 MB（-3.1 MB）**
- JavaScript：**48.8 → 45.7 MB（-3.1 MB）**
- `git`、`vim`、`nano`、`npm` 全部保留

### 2.6 实施结果

| 镜像 | 裁剪前 rootfs gzip | 裁剪后 rootfs gzip | 实测减少 |
|---|---:|---:|---:|
| Shell | 24.8 MB | 21.71 MB | -3.09 MB |
| JavaScript | 48.8 MB | 45.68 MB | -3.12 MB |
| Python | 142.7 MB | 139.56 MB | -3.14 MB |
| Java | 180.5 MB | 173.60 MB | -6.90 MB |
| C++ | 147.5 MB | 143.56 MB | -3.94 MB |
| **合计** | **544.3 MB** | **524.11 MB** | **-20.19 MB** |

说明：

- rootfs gzip 由 `podman export` 后 `gzip -9` 实测。
- `podman images` 的体积不会因新层删除文件而下降，因为旧层仍保留被删文件；c2w 使用合并后的
  rootfs，因此以 rootfs gzip 为准。
- 重新执行 `container:c2w` 后，`wasm.zst` 实际体积与清单以生成工件为准；最终合计与逐语言数据见 §4.1.1。

### 2.7 因策略不实施的激进项

| 项目 | 原估算收益 | 不实施原因 |
|---|---:|---|
| Python 删除 `build-base` + `python3-dev` | 约 -99 MB rootfs gzip | 破坏原生扩展构建 |
| Java 删除 `jmods` | 约 -81 MB wasm | 开发工具链，不属于 doc/help/桌面库 |
| Java 删除 `ct.sym` | 约 -7.4 MB | `javac --release 17` 失效 |
| C++ 删除 `lto-dump` | 约 -14.1 MB | 工具链 |
| C++ 删除 `ctest` / `cpack` | 未单独测量（与 Help 合计约 14 MB） | 工具链 |
| C++ 删除静态库 / LTO 运行时 | 约 -20 MB | 编译能力 |
| 删除整个 Vim | 约 -9.6 MB/镜像 | 会失去语法高亮 |

## 3. c2w 基础系统与内核

### 3.1 内核：已经非常精简

从 c2w 构建产物中读取：

- `bzImage`：**3,792,704 字节（约 3.6 MiB）**
- 内核配置：**873 个 `=y`，0 个 `=m`**
- `CONFIG_CC_OPTIMIZE_FOR_SIZE=y`
- 已关闭：SMP、KALLSYMS、DEBUG_INFO、模块、IPv6、netfilter、bridge、TUN、sound、DRM、XFS/BTRFS/NFS/CIFS、SquashFS 等
- 仍启用：ISO9660、ext4、overlayfs、9p、proc/sys/tmpfs、USB EHCI/storage、virtio、ACPI/EFI 等

还可以尝试关闭：

- `CONFIG_EFI`
- `CONFIG_ACPI` / `CONFIG_PM` / `CONFIG_SUSPEND` / `CONFIG_THERMAL`
- `CONFIG_RTC_CLASS` / `CONFIG_HW_RANDOM`
- `CONFIG_INPUT` / `CONFIG_HID` / `CONFIG_USB_HID` / `CONFIG_SERIO_I8042`
- `CONFIG_VT` / `CONFIG_VGA_CONSOLE`
- `CONFIG_IKCONFIG`、`CONFIG_RANDOMIZE_BASE`、未使用解压算法

预计总收益只有 **几百 KB 到 1 MB**，且需要重新验证 Bochs 启动。**不建议作为第一优先级。**

### 3.2 boot.iso / GRUB：比内核更值得裁

当前：

- `boot.iso`：11,137,024 字节（约 10.6 MiB）
- gzip：**6.25 MB**
- 其中 kernel 3.79 MB，其余大部分是 GRUB 模块、locale、字体等

实测用最小 GRUB core 重新生成：

```bash
grub-mkimage -O i386-pc-eltorito \
  -d ./grub-core -p /boot/grub \
  -c grub-min.cfg \
  -o core.img \
  biosdisk iso9660 linux

xorriso -as mkisofs -R \
  -b boot/grub/core.img -no-emul-boot \
  -boot-load-size 4 -boot-info-table \
  -o boot.iso /iso
```

结果：

- boot.iso：**11.14 MB → 4.30 MB raw**
- boot.iso gzip：**6.25 MB → 3.86 MB**
- 每个语言工件预计省 **约 2.4 MB**
- 已在 QEMU/SeaBIOS 中实际启动到 Linux 内核

尚未验证 Bochs/c2w 浏览器路径；这是落地前必须补的冒烟。

### 3.3 基础 rootfs：runc 最大

从 `rootfs.bin` 解出的 c2w 基础系统：

| 文件 | 原始大小 | gzip |
|---|---:|---:|
| `/sbin/runc` | 13.5 MB | **5.01 MB** |
| `/sbin/init` | 2.7 MB | 1.16 MB |
| `/bin/busybox` | 2.6 MB | 1.31 MB |
| `/bin/vmtouch` | 1.08 MB | 0.44 MB |
| `/sbin/tini` | 0.85 MB | 0.35 MB |
| **合计** | 约 20.7 MB | **约 8.3 MB** |

可选优化：

| 项目 | 潜在收益 | 风险 |
|---|---:|---|
| `runc` → Alpine `crun` | 约 4–5 MB gz | c2w init 硬编码 `/sbin/runc`；需要 OCI/namespace/cgroup/seccomp 兼容验证 |
| `tini` → Alpine `tini-static` | 约 0.3 MB gz | 低 |
| 移除/静态编译 `vmtouch` | 约 0.4 MB gz | 首次启动变慢 |
| 自定义 BusyBox applet 集 | 约 0.5–1 MB gz | 需要精确确认 init/runc 依赖 |
| Go `init` 重写/裁剪 | 约 1 MB 以内 | 收益低，风险高 |

Alpine `crun` 包安装大小约 **491 KB**；Alpine `tini-static` 约 **60 KB**，对比当前自建 tini 845 KB。

### 3.4 最大发现：wizer 预启动快照可以换成 native

c2w 默认 `OPTIMIZATION_MODE=wizer`，预启动内核并快照内存。实际用 `OPTIMIZATION_MODE=native` 重建 Shell：

| 指标 | wizer | native |
|---|---:|---:|
| wasm raw | 163.7 MB | **99.5 MB** |
| wasm.gz | 60.75 MB | **41.0 MB** |
| wasm-strip 后 gz | 60.18 MB | **40.4 MB** |
| Shell E2E | 14/14 通过 | **14/14 通过** |
| 首次命令耗时 | 5.6s | **10.7s** |
| 整轮 E2E | 33.5s | 51.0s |

结论：

- Shell 工件减少 **约 19.8 MB（32.5%）**
- 代价是首次启动多约 **5 秒**
- 在 400 kbps 下，20 MB 下载约 400 秒，换 5 秒启动非常划算
- 高速网络下 wizer 启动优势更明显

可考虑：

- 默认 native
- 同时保留 wizer/native 两套工件，按 `navigator.connection` / 首屏测速选择

Python/Java 内存更大，wizer 快照可能更大，native 收益可能超过 20 MB，需要逐语言测量。

### 3.5 Bochs debug 段

wasm 中存在约 2.6 MB 的 `.debug_*` 自定义段。`wasm-strip` 后：

- Shell wizer：60.75 → 60.18 MB
- Shell native：40.99 → 40.42 MB

每个工件约省 **0.57 MB**，无运行时风险，建议在 gzip/zstd 前执行。

### 3.6 不建议优先做的系统级优化

- 深度裁内核配置：收益 <1 MB，启动风险高
- 内核换 XZ/ZSTD：可能省 0.5 MB 左右，但解压更慢
- 去掉 Bochs USB/AVX：需要改 rootfs 挂载方式，收益只有几百 KB
- rootfs.bin 改 SquashFS：外层已经压缩，收益不确定，还要内核增加 SquashFS
- 重写 c2w init：收益小，风险大

## 4. 最终打包：gzip → zstd（已实施）

> 2026-12-05 已落地：构建输出 `runtime/cq-dev-<language>.wasm.zst`，R2 key 同步改为 `.wasm.zst`；
> 公开路由仍为 `/runtime/cq-dev-<language>.wasm`。浏览器 Worker 按 zstd magic 识别，优先使用原生
> `DecompressionStream("zstd")`，不支持时回退 `fzstd`；Cache 名升为 `codequest-c2w-runtime-v2`。
> 缓存与 SHA-256 仍针对压缩字节。

### 4.1 实测压缩收益

以下为未限制窗口的早期测量，仅用于比较压缩率；实际工件固定 `--long=26`，尺寸会略大：

当前 wizer 工件，`zstd 1.6.0 --ultra -22`：

| 语言 | 当前 gzip -9 | zstd --ultra -22 | 节省 |
|---|---:|---:|---:|
| Shell | 60.75 MB | **34.85 MB** | **-42.6%**（-25.90 MB） |
| JavaScript | 84.91 MB | **52.74 MB** | **-37.9%**（-32.17 MB） |
| Python | 178.66 MB | **104.31 MB** | **-41.6%**（-74.36 MB） |
| Java | 216.93 MB | **162.84 MB** | **-24.9%**（-54.09 MB） |
| C/C++ | 183.46 MB | **102.05 MB** | **-44.4%**（-81.41 MB） |
| **合计** | **724.71 MB** | **456.79 MB** | **-37.0%**（-267.92 MB） |

补充：

- `--long=27` / `--long=31` 体积收益很小，但 `fzstd 0.1.1` 会产生静默损坏；最终构建固定 `--long=26`（64 MiB 窗口）
- `zstd -19` 更快，但 Shell 为 47.46 MB，只比 gzip 少 21.9%
- `xz -9e` 在 Shell 上为 32.59 MB，比 zstd 再小约 6.5%，但解压更慢、解码器更重

### 4.1.1 裁剪后实测（2026-12-05）

镜像裁剪与 zstd 打包完成后，五个工件重新生成并写入 manifest：

| 语言 | 裁剪后 gzip -9 | zstd --ultra -22 --long=26 | 相对 gzip |
|---|---:|---:|---:|
| Shell | 58.89 MB | **32.72 MB** | **-44.4%**（-26.16 MB） |
| JavaScript | 81.84 MB | **51.86 MB** | **-36.6%**（-29.98 MB） |
| Python | 175.51 MB | **107.05 MB** | **-39.0%**（-68.46 MB） |
| Java | 210.06 MB | **163.20 MB** | **-22.3%**（-46.86 MB） |
| C/C++ | 179.59 MB | **101.82 MB** | **-43.3%**（-77.76 MB） |
| **合计** | **705.88 MB** | **456.66 MB** | **-35.3%**（-249.22 MB） |

补充：

- 裁剪前旧 gzip 工件合计约 712.82 MB；最终 zstd 合计 456.66 MB，减少 **256.16 MB（35.9%）**。
- 最终 zstd 与裁剪前旧 zstd 估算 456.79 MB 基本持平；体积收益主要来自 zstd 相对旧 gzip 的压缩率，镜像裁剪贡献约 6.94 MB gzip。
- rootfs gzip 的 20.19 MB 收益没有等比例传导到 wasm.gz：旧 gzip → 新 gzip 仅减少
  约 6.94 MB，说明 c2w 产物的压缩率与 rootfs gzip 不能简单线性换算。
- 实际工件以 `runtime/container-environments.json` 为准；每个工件的 SHA-256 也随 zstd 字节更新。

### 4.2 叠加 native 模式

Shell 实测：

| 方案 | 体积 |
|---|---:|
| 裁剪前 wizer + gzip | 60.75 MB |
| 裁剪前 wizer + zstd | 34.85 MB |
| native + gzip | 40.99 MB |
| **native + zstd** | **29.74 MB** |
| 裁剪后 wizer + zstd（实测） | **32.72 MB** |

裁剪后当前工件已从 60.75 MB 降到 32.72 MB（-46.1%）；native 模式仍需按新镜像逐语言重测。

### 4.3 浏览器解压限制

当前 Chromium 实测：

```text
DecompressionStream("gzip")   ok
DecompressionStream("zstd")   Unsupported compression format
```

因此不能只替换构建脚本里的 `gzip` 命令。可选方案：

**方案 A：保留 raw zstd 字节，前端 JS 解压（已采用）**

- 工件仍无 `Content-Encoding`
- Range 断点续传、SHA-256、Cache API 逻辑不变，SHA/bytes 针对 zstd 字节
- `container-runtime-cache.ts` 增加 zstd magic 检测：`0x28 0xB5 0x2F 0xFD`
- 使用 `fzstd`：
  - 包体积约 **6.9 KB gzip**
  - Node/V8 实测：Shell 163.7 MB 解压 **0.8s**，Java 469.5 MB 解压 **2.1s**
  - 浏览器 Worker 中预计稍慢，但仍可接受
- 可先检测 `DecompressionStream("zstd")`，支持则走原生，否则回退 `fzstd`
- **窗口限制**：`fzstd 0.1.1` 只能正确解码 `--long=26` 及以下；`--long=27/31` 会在较大工件上
  静默产生损坏字节（实测 Shell 在 104,447,036 字节处开始不一致）。构建必须固定 `--long=26`。

**方案 B：HTTP `Content-Encoding: zstd`**

Chromium 支持 HTTP 层 zstd 自动解压，但当前链路依赖：

- 原始压缩字节的 SHA-256
- Range 断点续传
- 不设置 `Content-Encoding` 以保证 Cache API 表示一致

走 HTTP `Content-Encoding` 会同时破坏这三件事，**不建议作为第一步**。

### 4.4 构建注意：必须从文件输入 zstd

实测 `fzstd` 解压：

| zstd 输入方式 | Shell 解压耗时 | Java 解压耗时 |
|---|---:|---:|
| 从文件输入 | 0.8s | 2.1s |
| 从 stdin/pipe 输入 | 37.7s | 109.5s |

两种产物体积只差 4 字节，但 fzstd 解压速度差 40–50 倍。构建必须先解出 raw `.wasm` 文件，再执行：

```bash
zstd -T0 --ultra -22 --long=26 -f raw.wasm -o artifact.zst
```

不要写成：

```bash
gzip -dc x.wasm.gz | zstd -T0 --ultra -22 --long=26 > artifact.zst
```

### 4.5 已改的地方

- `scripts/containers/build-c2w.mjs`
  - 输出 `.wasm.zst`
  - 先 raw 文件，再 zstd `--ultra -22 --long=26`
  - `zstd -t` 校验
  - 更新 manifest 的 bytes/sha256
- `packages/runtime-shell/src/container-runtime-cache.ts`
  - 增加 zstd magic
  - 引入 `fzstd`，增加 zstd 解压分支
  - 缓存/SHA 仍针对压缩字节
- `src/routes/runtime-assets.ts`
  - R2 key：`.wasm.gz` → `.wasm.zst`（已完成）
  - 继续保持 `Content-Type: application/wasm`，不设置 `Content-Encoding`
- `scripts/upload-runtime-assets.mjs`
  - 后缀匹配改 `.wasm.zst`
- `scripts/patch-c2w-workers.mjs`
  - 读取 shell 工件大小用于进度，后缀已改
- `scripts/test-r2-runtime.mjs`、`test-terminal-vim.mjs`、`test-classic-c2w.mjs`、`test-container-inspector.mjs`、`test-container-selector.mjs`
  - `.wasm.gz` 路径和 gzip magic 校验已改为 `.wasm.zst` / zstd magic
- `tests/backend/runtime-assets.test.ts`
- `tests/frontend/c2w-runtime-cache.test.ts`
- `tests/frontend/c2w-worker-bundle.test.ts`
- `docs/Container-Shell.md`、设计书里的工件名/压缩说明
- Cache 名已从 `codequest-c2w-runtime-v1` 升到 `v2`

Pyodide/Clang/Java 的 `.wasm.gz` 是另一条链路，本文的 zstd 数字不包含它们。

### 4.6 构建成本

`zstd -T0 --ultra -22 --long=26` 实测：

| 语言 | 压缩耗时 |
|---|---:|
| Shell | 约 62s |
| JavaScript | 约 95s |
| Python | 约 225s |
| Java | 约 197s |
| C++ | 约 249s |
| **合计** | **约 14 分钟** |

内存峰值约 1.3 GB。开发环境可用 `-19`，发布环境用 `--ultra -22`。

客户端内存：

- Java 原始 wasm 469.5 MB，zstd 162.8 MB
- 解压时峰值约 630 MB
- 现有 gzip 方案也要解出 469.5 MB，压缩侧还有 216.9 MB；zstd 反而降低压缩侧内存
- 低端设备建议后续考虑 `fzstd` 流式解压

## 5. 推荐实施顺序

1. **语言镜像按 doc/help/桌面库裁剪（已完成）**：Vim doc、CMake Help、Java 桌面库；保留语法高亮与开发工具链
2. **试跑 native 全语言**：`--build-arg OPTIMIZATION_MODE=native`，比较五个工具体积和首次启动
3. **加 `wasm-strip`**：每个工件省约 0.57 MB
4. **最小 GRUB boot.iso**：每个工件省约 2.4 MB，补 Bochs/c2w 冒烟
5. **最终打包换 zstd**：先 raw zstd + fzstd 路线，更新路由/清单/测试
6. **可选基础 rootfs 优化**：tini-static、vmtouch、自定义 BusyBox；crun 单独实验
7. **内核配置**：除非还差最后一两 MB，否则不动

Shell 组合估算：

```text
60.75 MB（当前）
→ 41.0 MB（native）
→ 40.4 MB（strip debug）
→ 38.0 MB（最小 boot.iso）
→ 约 35 MB（Vim 文档；spell 保留）
→ 约 30–32 MB（基础 rootfs 优化）
```

总减幅约 **50%**。若再叠加内容裁剪和 zstd，其他语言也需要重新测量。

## 6. 验证记录

- 五个镜像删除 Vim `doc` 后，`vim --clean -es` + `hlget("Comment")` 语法高亮检查全部通过
- 五个镜像保留 `spell`、`syntax`、`autoload`、`ftplugin`、`indent`、`colors`
- Java 保留 `jmods` / `ct.sym`；`javac --release 17`、`java`、`jlink` 正常
- Java 删除桌面库后控制台 `javac` / `java` / `jlink` 正常，GUI/AWT 不可用
- Python 保留 `build-base` + `python3-dev`；最小 C 扩展可编译并导入
- C++ 删除 CMake `Help` 后 `cmake -S/-B`、`cmake --build`、`ctest`、`cpack`、`lto-dump` 正常
- rootfs gzip 五个镜像合计 544.3 → 524.11 MB（-20.19 MB，实测）
- 最小 GRUB ISO 在 QEMU/SeaBIOS 中启动到 Linux 内核
- native Shell E2E：14/14 通过，首次命令 10.7s（wizer 5.6s）
- `wasm-strip` 后 Shell wizer 60.75 → 60.18 MB
- zstd 体积与 `fzstd` 解压速度见 §4

## 7. 未决问题

- native 模式下五个语言的体积与启动时间
- 最小 GRUB boot.iso 在 Bochs/c2w 浏览器路径中的兼容性
- `fzstd` 在真实浏览器 Worker 中的解压时间和内存峰值
- Java/Python 首次启动在低内存设备上的表现
- Python 原生扩展编译能力已保留，不再作为待决问题
- `runc` → `crun` 的 OCI 行为兼容性
- zstd 切换后 R2 上传、Range、断点续传和陈旧缓存清理的完整验收
