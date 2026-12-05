# Third-Party Notices · CodeQuest

本仓库主代码使用 MIT 许可（见 `LICENSE`）。以下第三方组件按其原始许可分发，不并入主代码许可。

## 运行时工件（vendored）

### Java：`apps/web/public/java/`（来自 `@live-codes/java-wasm@0.1.0`）

- 包许可：Apache-2.0（`THIRD-PARTY-NOTICES-clang.md` 之外的原始声明见 `node_modules/@live-codes/java-wasm/LICENSE`）
- TeaVM / teavm-javac / Vsprocessing fork：Apache-2.0
- **内含 OpenJDK javac：GPLv2 + Classpath Exception**。完整声明、对应源码指针与许可全文见上游包的 `THIRD-PARTY-NOTICES.md`（本项目 vendored 副本：`node_modules/@live-codes/java-wasm/THIRD-PARTY-NOTICES.md`，发布物需随包携带）。
- 工件：`compiler.wasm` 5.2MB、`runtime-classlib-teavm.bin` 2.2MB、`compile-classlib-teavm.bin` 0.21MB、`compiler.wasm-runtime.js`、`compiler.wasm-deobfuscator.wasm`、`worker-java.js`、`java-wasm.iife.js`。
- 校验和：见 `apps/web/public/java/manifest.json`。

### C/C++：`apps/web/public/clang/`（来自 `@live-codes/clang-wasm@0.3.0`）

- 包许可：MIT；底层 `@wasm-idle/llvm-core`、`@bjorn3/browser_wasi_shim` 按各自许可。
- 工件：Clang 22 / lld / memfs / sysroot，共约 28MB（解压约 84MB）。
- 校验和随工件附带：`apps/web/public/clang/asset-receipts.json`。
- 完整声明见 `THIRD-PARTY-NOTICES-clang.md`。

## 依赖与参考（通过 npm 安装，不 vendored）

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| RPGJS v5（`@rpgjs/client@5.5.1`、`@rpgjs/server@5.4.1`、`@rpgjs/tiledmap@5.0.3`、`@rpgjs/script@5.3.0`、`@rpgjs/vite@5.0.6`） | MIT | 2D 游戏客户端/服务端、Tiled 地图、沙箱脚本与构建工具；通过 npm 固定版本安装，不 fork |
| CanvasEngine / PixiJS | MIT | RPGJS v5 的客户端渲染、组件、纹理与精灵运行时 |
| container2wasm | Apache-2.0 | shell 容器会话路线（M4 spike 使用其 `c2w` 工具，不改源码） |
| fzstd | MIT | 浏览器 Worker 内解压 c2w 的 zstd 工件；原生 `DecompressionStream("zstd")` 不可用时回退 |
| Pyodide | MPL-2.0 | Python 运行时 |
| Monaco Editor | MIT | 代码编辑器 |
| React / Vite / Hono / zod / ulid | MIT | 前端与后端框架 |
| driver.js 1.4.x | MIT | 学习端首次进入经典课程引导浮层（`apps/web/src/tour/`） |
| markdown-it / `@mdit/plugin-katex` / KaTeX | MIT | classic 教师笔记与学员题面的安全 Markdown、数学公式排版；CSS 与字体本地打包 |
| highlight.js | BSD-3-Clause | Markdown 围栏代码块语法高亮 |

### 独立文档站（`apps/docs/`）

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| Docusaurus 3.10.2（core、preset-classic、theme-classic、content-docs/pages/blog、sitemap 等官方包） | MIT | 生成 `/docs/` 双语静态站点 |
| `@easyops-cn/docusaurus-search-local@0.55.3` | MIT | 构建时生成本地搜索索引，不依赖 Algolia 或外部搜索服务 |
| Lunr / `@node-rs/jieba` / autocomplete.js / mark.js | MIT | 英文与中文分词、搜索建议和结果高亮 |
| `lunr-languages` | MPL-1.1 | Lunr 语言分析器 |
| webpack / Babel / MDX / Prism React Renderer | MIT | 客户端与服务端静态渲染、Markdown/MDX 与代码高亮 |
| remark-math / rehype-katex / KaTeX | MIT | 构建期解析并渲染文档站数学公式；CSS 与字体本地打包 |
| comlink | Apache-2.0 | 本地搜索 Worker 通信 |
| React / React DOM | MIT | Docusaurus 页面渲染（与学习端共用许可类别） |

这些组件通过 npm 安装并随构建产物分发，不修改其源码。Docusaurus 产物含首帧主题与 baseUrl 检查所需的内联脚本；`/docs/` 由 Static Assets 直接托管，不应用学习端/管理端 Worker 的 CSP。

Java 进阶篇若后来采用 container2wasm JDK 镜像，按补充选型文档 §7 使用 Eclipse Temurin/Adoptium（MIT-style）JDK，并继续排除 CheerpJ。

## 语言开发容器（`scripts/containers/`）

这些镜像用于本地开发、CI 和 container2wasm 转换，不在服务端执行学员代码。

| 组件 | 许可 | 来源 |
| --- | --- | --- |
| Alpine Linux / apk | MIT | <https://alpinelinux.org/about/> |
| BusyBox | GPL-2.0-only | <https://busybox.net/> |
| OpenJDK 21 | GPL-2.0-with-classpath-exception | <https://openjdk.org/legal/gplv2+ce.html> |
| Node.js / npm | Node.js MIT + npm Artistic-2.0 / npm License | <https://github.com/nodejs/node> 、 <https://github.com/npm/cli> |
| CPython / pip | Python Software Foundation License | <https://docs.python.org/3/license.html> 、 <https://github.com/pypa/pip> |
| GCC / GDB / CMake | GPL-3.0-with-GCC-exception / GPL-2.0 / BSD-3-Clause | 各上游项目 |
| Git / Vim / Nano | GPL-2.0 / Vim License / GPL-3.0 | 各上游项目 |

发布容器工件时应保留各包的原始许可与源码获取指针；OpenJDK 的 GPL+Classpath Exception 声明需随
Java 镜像一起提供。
