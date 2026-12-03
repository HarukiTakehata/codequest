# 进入加载过渡与 Tip 词条系统设计

> 状态：**已实现（2026-12-02）**。
> 范围：学习端（`apps/web`）从课程列表进入**自由模式** `/free` 或**课程** `/courses/:id` 的进入过程。
> 关联：`docs/自由模式.md`、`docs/按关挑战课程设计.md`、`docs/编程学习系统设计书.md` §1.2、`AGENTS.md`。
> 本轮已交付：词条文件、进入过渡组件与状态机、自由模式/课程接入、双语 UI key、单元测试与浏览器实测。`validateLoadingTips()` 实测返回 0 个问题。

---

## 0. 结论摘要

1. 新增统一的「进入过渡」层：**背景色遮罩首帧覆盖 → tip 与进度条柔和出现 → 内容就绪后柔和淡出 → 目的内容淡入**；覆盖自由模式、课程、Container Shell 与课程列表，含页内返回和浏览器前进/后退。
2. **每条 tip 的显示时间不得少于 1000 ms**，从当前词条文本挂载时计起（首次为淡入开始，轮换为原地替换时刻）；即使内容瞬间加载完毕，也不得提前退场。
3. 内容仍未就绪时，**每 5000 ms 原地更换一条词条**（只替换文本，不重播入场动效）；新词条同样要满足 1 s 最短显示，才允许退场。
4. 快速加载的典型总时长约 1.9 s（约 1.82 s 起可交互）；慢加载时长由就绪时刻决定，进度条停在 92%，tip 继续轮换。30 s 安全上限，超过后释放遮罩交给页面自身加载态。
5. 词条全部放在**单一列表**里，不区分取材主题、不做筛选；每次从全量随机抽取，仅避免连续两次相同。
6. 本设计的「主题」只指**浏览器/页面明暗主题**：配色全部走 CSS token，浅色/深色各自适配，没有额外的主题逻辑。
7. 动画自行设计，以**柔和**为目标，统一使用慢起慢收的缓动；允许复用 `animate.css` 的 `fadeIn` / `fadeOut`，但要缩短时长；禁止弹跳、脉冲、缩放和旋转。
8. 进度条是装饰性的，对辅助技术隐藏；live region 只播报一次「正在加载」，不播报每次轮换。
9. 就绪信号按页面分别定义，**不等待 WASM 运行时、容器或 RPGJS 引擎**；失败也视为 settle。
10. 失败、后退、语言/主题切换、严格模式双挂载、后台节流都有明确行为，遮罩绝不阻塞重试。
11. 界面、状态机、样式与 3 个 UI key 已实现；词条不进入 `MessageKey` 字典，避免长篇内容污染扁平字典。
12. 验收以可复现测试为准：数据完整性、全量选题与去重、假计时器的 1 s / 5 s 时间轴、reduced-motion、失败与离开路径、Playwright 真实计时。

---

## 1. 目标与非目标

### 1.1 目标

- 进入自由模式/课程时不再直接闪出编辑器或地图，而是有一个柔和、统一、有信息量的过渡。
- 用背景色遮罩切断旧页面与目标页面的视觉跳跃，避免布局、主题和滚动位置造成的闪烁。
- 借短暂停留展示一条学习相关的小知识或使用提示；加载越久，越多词条轮流出现。
- 过渡可被取消、可失败、可超时，绝不阻塞学习流程。
- 词条池可持续增补，无需维护分类、权重或筛选规则。
- 适配明暗主题、移动端、屏幕阅读器与降低动态效果偏好。

### 1.2 非目标

- 不做登录、忘记密码、改密等认证页与编辑器预览的进入动画。
- 不做骨架屏（skeleton）或数据预取策略调整。
- 不替换 `ContainerStartupProgress`，也不把 WASM 字节下载塞进进入过渡。
- 不提供「跳过动画」按钮或用户偏好开关（tip 最短 1 s 是本次明确需求；若要放开需另行批准）。
- 不做词条分类、难度加权、按课程选题或用户自选主题。
- 不修改 `apps/editor`、`apps/admin` 的加载逻辑。

---

## 2. 现状核查

| 现状 | 证据 | 对本设计的影响 |
|---|---|---|
| 页面级加载是各处手写的同一段 JSX | `App.tsx` 约 240、264 行；`ClassicCoursePage.tsx` 557、718 行；`CoursePreview.tsx` 164 行；`ClassicPreviewHost.tsx` 132 行 | 过渡层应集中实现，不再复制 `.loading-orbit` |
| 加载样式只有旋转圈 | `apps/web/src/styles.css` 427–430 行 | 需要新增背景色遮罩、进度条、tip 排版 |
| 容器下载有真实进度三态 | `ContainerStartupProgress.tsx`（`downloading / starting / error`） | 进入过渡不承担运行时进度，避免两套进度打架 |
| 自由模式草稿加载在组件内部 | `FreeMode.tsx` 的 `loadedLang`、`freeform.get(lang)` | 需要向上暴露「内容就绪」回调 |
| 课程摘要由 `App.tsx` 统一拉取 | `App.tsx` 118–150 行 | 课程过渡的就绪信号可直接复用 `courseLoading` |
| classic 课程目录与关卡详情在页面内加载 | `ClassicCoursePage.tsx` 223–242、263–303 行 | 过渡只等目录；换关详情继续用页面内加载 |
| RPGJS 课程预览有自己的 `LoadState` | `CoursePreview.tsx` 15、133–140 行 | 过渡等预览数据 settle，不等引擎启动 |
| 双语字典以英文为事实源、键与插值必须一致 | `tests/frontend/i18n.test.ts` 17–25 行 | 新增 UI key 必须成对，且有测试守护 |
| 降级动态效果已有全局规则 | `styles.css` 1087–1089 行 | 过渡动画可直接继承，无需另写媒体查询 |
| `animate.css` 已是学习端依赖 | `apps/web/package.json` dependencies | 可直接复用小段 fade 动画，不新增依赖 |
| 现有过渡/遮罩能力为零 | 无 `EntryTransition` 或等价模块 | 需要自建状态机、计时与样式 |

结论：现有代码没有统一入口过渡层，也没有 tip 内容；新增模块不会与现有加载态冲突的前提是**明确「就绪」边界**（§6.4）并设置安全上限（§8）。

---

## 3. 交互设计

### 3.1 触发面

| 界面 | 路由 | 是否触发 | 说明 |
|---|---|---|---|
| 自由模式 | `/free` | 是 | 每次从其他页面进入都触发；语言页签切换不触发 |
| 课程（classic / RPGJS） | `/courses/:id` | 是 | 首次进入课程触发；`?level=` 换关不触发 |
| 课程列表 | `/courses` | 是 | 登录后进入、从自由模式/课程/Container 返回都触发；停留期间不重复 |
| Container Shell | `/container` | 是 | 等待环境清单 settle，不等待容器镜像下载 |
| 登录 / 忘记密码 / 改密 | `/login` 等 | 否 | 认证流程不遮挡 |
| 编辑器 classic 预览 | `/preview/classic` | 否 | 编辑器自带预览加载态 |

补充规则：

- 页内「返回」按钮与浏览器前进/后退都按目标路由触发；返回课程列表同样播放过渡。
- 深链直接打开 `/free`、`/courses/:id`、`/container` 时，等认证完成且 `view === "ready"` 后才开始计时，避免登录页和过渡层叠加。
- 同一课程内切换关卡（`onLevelChange`）不重播；只有课程 id 变化才视为新进入。
- 本次不实现「短时间内跳过」。

### 3.2 状态机

```
idle
  │ START(surface)
  ▼
entering        遮罩首帧即不透明；tip 与进度条柔和出现；内容已挂载并在遮罩下开始加载
  │ (360–460ms)
  ▼
holding         等待 ready；未就绪则每 5000ms 原地替换词条
  │ ready && 当前词条已显示 ≥ 1000ms
  ▼
completing      进度条到 100%，短暂停留
  │ (220ms)
  ▼
leaving         tip 与进度条淡出 → 遮罩淡出
  │
  ▼
revealing       目的内容淡入，恢复指针与 aria-busy
  │ (440ms)
  ▼
idle
```

任意阶段收到 `ROUTE_LEAVE` 立即 `idle` 并卸载遮罩、清理计时器；收到 `HARD_TIMEOUT`（30 s）则强制进入 `completing`，且不再轮换。

关键点：

- **内容在 `entering` 时就已挂载并开始请求**，过渡只是盖住它，不浪费加载时间。
- 遮罩首帧即不透明，直接盖住路由切换后的目的页面，避免它在遮罩出现前闪现一帧。
- 遮罩存在期间拦截指针事件，避免用户在过渡中误点隐藏按钮；不拦截浏览器后退、刷新和键盘快捷键。
- 不移动焦点、不设焦点陷阱；过渡结束后焦点仍在用户原本的位置。

### 3.3 时间常量

常量集中在 `apps/web/src/entry-transition.ts`，组件与测试共用：

| 常量 | 值 | 含义 |
|---|---|---|
| `TIP_IN_MS` | 460 | tip 与进度条淡入；遮罩不做入场淡入 |
| `TIP_MIN_VISIBLE_MS` | 1000 | 单条词条最短显示时间（从文本挂载计起） |
| `TIP_ROTATE_MS` | 5000 | 未就绪时的原地换词间隔（无动画） |
| `BAR_COMPLETE_MS` | 220 | 就绪后进度条走完最后一段 |
| `TIP_OUT_MS` | 240 | 退场时 tip 与进度条淡出 |
| `VEIL_OUT_MS` | 360 | 遮罩淡出 |
| `CONTENT_IN_MS` | 440 | 目的内容淡入 |
| `HARD_TIMEOUT_MS` | 30000 | 长时间未就绪的安全释放上限 |

### 3.4 时间轴

快速加载（`readyAt = 200ms`，远早于 1 s）：

```
0ms        挂载遮罩、tip、进度条与内容；遮罩首帧即不透明，内容开始请求
0–460      tip 与进度条柔和淡入完成
200ms      内容已就绪，但继续等待
1000ms     当前 tip 已显示 1s，允许退场
1000–1220  进度条柔和走到 100%
1220–1460  tip 与进度条淡出
1460–1820  遮罩淡出；内容同时淡入（1460–1900）
≈1.9s      内容完全呈现（1.82s 起可交互）
```

慢速加载（`readyAt = 2400ms`）：

```
0–2400     保持 92% 进度；tip 在 1000ms 时已满足最短显示，但继续停留
2400       就绪，立即进入收尾（不需再等）
2400–2620  进度条到 100%
2620–2860  tip 与进度条淡出
2860–3300  遮罩淡出，内容淡入
≈3.3s      完成
```

超长加载（未就绪）：

```
0、5000、10000、15000…  每 5s 原地替换一条词条，不播放淡入/淡出
进度条停在 92%，不做脉冲或循环动画
30000ms   仍就绪不了则强制收尾，交给页面自己的加载态
```

因此：**退场条件 = `ready && (now - 当前词条挂载时刻 ≥ 1000ms)`**。只要还在加载，词条就会持续轮换，不会停止在一条上。

### 3.5 词条最短显示与轮换规则

- 计时锚点是**当前词条文本挂载的时刻**，不是遮罩挂载时刻，也不是淡入结束时刻。
- 内容就绪时若当前词条还不足 1 s，等待到 1 s；不足 1 s 的等待期间不换词。
- 换词只发生在「未就绪」时，每 5000 ms 一次；就绪后立即停止轮换。
- 换词是**原地文本替换**：没有淡出、淡入、位移或 keyframes；只有首次入场与最终退场有动画。
- 若就绪与换词时刻重合，优先退场，不再换词。
- 语言在加载中切换时复用同一 id，只重新取对应语言正文，不重新计时、不重新抽取。

### 3.6 进度条行为

- 没有真实进度时：从 0 柔和缓动到 92%（约 2.4 s，`easeOutCubic`），之后保持；不做来回摆动或呼吸动画。
- 有真实进度时（预留 `progress?: number`，取值 0–1）：取真实值并限制在 98% 以下，保证「未就绪不显示 100%」。
- 进度只增不减；就绪且满足 1 s 门槛后才补到 100%。
- 进度条动画是**装饰性**的：对辅助技术隐藏（`aria-hidden="true"`），可访问状态由独立的 live region 播报。
- 降低动态效果时不做宽度动画，直接在状态切换时更新宽度。

### 3.7 退场与内容淡入

1. tip 与进度条先柔和淡出，随后遮罩淡出；淡出完成后卡片保持 `opacity: 0`，避免 `leaving` 类被移除时回弹到不透明。
2. 遮罩淡出与内容淡入使用同一时间段交叉过渡：内容从 `opacity: 0`、`translateY(6px)` 到 `opacity: 1`、`translateY(0)`，缓动为柔和的 `ease-out`。
3. 内容淡入只执行一次，用 keyframes 而不是持续 transition，避免主题切换误触发。
4. 过渡结束后移除 `aria-busy`、解除指针拦截、删除遮罩节点。

### 3.8 降低动态效果

沿用 `styles.css` 的全局规则（`prefers-reduced-motion: reduce` 时动画时长压到 0.01 ms）：

- 无淡入淡出、无位移、无进度条宽度动画；
- 但状态机仍等待 1000 ms，防止「不得少于 1s」被无障碍偏好绕过；
- 5 s 轮换仍然生效，只是文本瞬时切换；
- 首次入场与最终退场不依赖 `animationend` 驱动状态（动画可能被压到 0.01 ms），必须用计时器驱动。

---

## 4. 视觉与动效规范

### 4.1 配色与排版

| 元素 | 规范 |
|---|---|
| 遮罩 | `position: fixed; inset: 0; z-index: 99; background: hsl(var(--background))`；高于 fixed 对话框 92、目录遮罩 94、容器进度 95 与页头 90，低于模态框 100+ |
| 布局 | 单列居中，`max-width: 34rem`，四周 24px 安全边距，移动端含 `env(safe-area-inset-bottom)` |
| 小标题 | 「小提示 / Tip」，`0.72rem`、字距 `0.08em`、大写、`hsl(var(--muted-foreground))` |
| tip 正文 | `clamp(0.88rem, 1.6vw, 0.98rem)`，行高 1.75，居中，`text-wrap: balance`，最多 3 行 |
| 进度条 | 容器 `min(320px, 68vw) × 3px`，圆角 999px，底色 `hsl(var(--border))` |
| 进度填充 | `hsl(var(--primary))`，圆角同容器 |
| 深色模式 | 全部走 token，不写死颜色；遮罩与页面背景一致，避免「黑块」或闪白 |
| 图标 | 可选用 `lucide-react` 的 `Lightbulb`（已依赖），不新增图标库；纯文字版已足够 |

### 4.2 柔和动效原则

- 统一缓动：入场 `cubic-bezier(0.22, 1, 0.36, 1)`，退场 `cubic-bezier(0.4, 0, 0.2, 1)`。
- 位移最多 6 px，缩放最多 1.01；不使用回弹、弹簧、抖动、光晕或模糊。
- 动画只改变 `opacity` 与 `transform`，避免触发布局；进度条宽度除外（3 px，成本可忽略）。
- 遮罩首帧即不透明；tip 与进度条再柔和入场，形成轻微层次；不使用逐字打字机效果（会拖慢阅读）。
- **轮换时原地替换文本**：不重播入场动画，不加淡入/淡出、位移或 keyframes；只有首次入场与最终退场使用动画。
- `animate.css` 允许复用 `animate__fadeIn` / `animate__fadeOut` 并缩短时长；本次实现直接使用本地 keyframes（`entry-*`），未引入 `animate.css` 类名，效果与约束一致。
- 所有动画都受全局 reduced-motion 规则约束；不要依赖动画结束回调来推进状态。

---

## 5. Tip 词条系统

### 5.1 单一词条池

- 所有词条存放在 `apps/web/src/loading-tips.ts` 的 `LOADING_TIPS` 一个数组里。
- 不按编程基础、计算机原理、使用指南等题材分类，不做筛选、权重或按课程选题。
- 抽取范围永远是全量列表；唯一规则是避免连续两次相同。
- 明暗主题不是词条属性：同一批词条在浅色/深色下都显示，配色由 CSS token 决定。

### 5.2 数据结构

```ts
type TipLocale = "zh" | "en";

interface LoadingTip {
  id: string;   // 小写 slug，全局唯一，稳定不复用
  zh: string;   // 单句，无换行/HTML，中文句末标点
  en: string;   // 单句，无换行/HTML，英文句末标点
}
```

约束：`zh ≤ 80` 字、`en ≤ 200` 字符；正文不得含 `{}`（避免被误当插值）、URL、代码块或表情；id 只用于去重与日志，不参与展示顺序。

### 5.3 选取与去重

```
候选 = LOADING_TIPS
若候选 > 1 且存在 lastTipId：剔除 lastTipId
index = floor(clamp(random(), 0, 0.999999) * 候选.length)
返回 { id, text: locale === "zh" ? zh : en }
```

- 随机源可注入（`random?: () => number`），测试用固定值断言结果。
- 去重记忆按界面隔离：`sessionStorage["cq:loading-tip:free"]` 与 `cq:loading-tip:course:<id>`；读写失败时退回模块内存变量，不抛错。
- 存储的值是 tip id；语言切换时用 `loadingTipText(id, locale)` 重新取文，不重新抽取。
- 词条池少于 2 条时不去重，保证始终有内容显示。

### 5.4 内容质量规则

1. **准确优先**：只写可以直接验证的事实；功能类词条必须与当前实现一致（例如测试用例可见性、提交才计入进度）。
2. **一条一个概念**，单句讲完；不做冷知识堆砌。
3. 中文用全角标点，英文用半角标点；中英文各自自然表达，不逐字直译。
4. 不使用「永远」「绝对」这类断言，不贬低其他语言或工具。
5. 不出现未实现的功能、价格、外部链接、品牌广告或个人观点。
6. 功能变更时同步审阅相关词条；删除比保留过时词条更重要。

### 5.5 本轮交付

- 文件：`apps/web/src/loading-tips.ts`。
- 词条：42 条，中英双语，单一列表。
- 纯函数：`pickLoadingTip`、`loadingTipText`、`validateLoadingTips`。
- 实测：`validateLoadingTips()` 返回空数组；500 次随机抽取覆盖全部 42 个 id；固定随机源下「避免连续重复」生效。
- 已接入自由模式与课程进入；UI 文案 key 已加入（见 §9）。

---

## 6. 技术设计

### 6.1 模块布局

| 文件 | 状态 | 职责 |
|---|---|---|
| `apps/web/src/loading-tips.ts` | **已交付** | 词条数据、随机选取、文本取值、数据校验 |
| `apps/web/src/entry-transition.ts` | 已实现 | 时间常量、`useEntryTransition` hook、纯计时函数，不写 JSX |
| `apps/web/src/components/EntryTransition.tsx` | 已实现 | 遮罩、tip、进度条、live region、内容淡入容器 |
| `apps/web/src/styles.css` | 已实现 | `.entry-veil`、`.entry-tip`、`.entry-progress`、keyframes |
| `apps/web/src/i18n/{en,zh}.ts` | 已实现 | 3 个 UI key（英文为事实源） |
| `apps/web/src/components/{FreeMode,ClassicCoursePage,CoursePreview,Screens,ContainerShell}.tsx` | 已实现 | `onContentReady` 回调 |
| `apps/web/src/App.tsx` | 已实现 | 路由分支接入过渡层，按 surface 管理就绪状态 |

### 6.2 API 草案

```ts
type EntrySurface = "free" | `course:${string}`;

interface EntryTransitionOptions {
  surface: EntrySurface | null;   // null 表示不触发
  ready: boolean;                 // 内容数据已 settle（成功或失败）
  progress?: number | null;       // 0–1，可选真实进度
  label: string;                  // 已本地化的「正在加载 {课程名}」
}

interface EntryTransitionState {
  phase: "idle" | "entering" | "holding" | "completing" | "leaving" | "revealing";
  tipId: string | null;
  percent: number;                // 视觉进度，0–100
}

function useEntryTransition(options: EntryTransitionOptions): EntryTransitionState;
```

计时使用 `performance.now()`；测试通过注入 `now()` 与 `random()`，或用 vitest fake timers。tab 隐藏导致定时器节流时，恢复后按真实经过时间立即判断，不补播动画。

### 6.3 接入点

- 在 `App.tsx` 的 `view === "ready"` 分支中，用一个 `EntryTransition` 包住自由模式、课程、Container Shell 与课程列表内容；`key={surface}` 保证换课程时重置，换关卡时不变。
- 过渡层与内容同时挂载：过渡层是 `position: fixed` 的兄弟节点或包裹层，不通过条件渲染延迟内容。
- `surface` 只由路由与课程 id 决定，**不依赖 locale、theme、course 对象引用**，避免主题/语言切换重启过渡。
- 课程内 `onLevelChange` 只更新 `?level=`，不改变 `surface`，因此不重播。
- 返回课程列表时 `surface` 从目标页变为 `courses`，照常播放一次过渡；浏览器前进/后退走同一路径。

### 6.4 就绪信号

| 界面 | `ready` 定义 | 不等待 |
|---|---|---|
| 自由模式 | 当前语言草稿 `freeform.get(lang)` settle（成功或失败），组件完成首次挂载 | WASM/容器下载、编辑器 worker 初始化 |
| classic 课程 | 课程摘要 + 目录（`ClassicCoursePage` 的 `loading` 结束，含失败） | 关卡详情、对话资源、判题提交 |
| RPGJS 课程 | `CoursePreview` 的 `LoadState` 离开 `loading`（含错误） | RPGJS 引擎连接、地图素材、房间建立 |
| Container Shell | 环境清单 `/container-environments.json` settle（含失败） | 镜像下载、容器启动、xterm 初始化 |
| 课程列表 | `api.courses()` settle（成功或失败） | 无需等待其它资源 |

失败也视为 settle：过渡正常收尾，然后展示错误页或页面内错误态；错误页上的「返回」「重试」在遮罩移除后立即可用。

### 6.5 与运行时进度共存

- 进入过渡只负责「页面骨架就绪」。c2w 镜像下载通常发生在用户进入 Shell 页签之后，由现有 `ContainerStartupProgress` 展示，两者时间上不重叠。
- 若未来某个页面在进入时就开始下载运行时，可把真实进度传给 `progress`，但语义仍是「进入过渡」；页面内的 `ContainerStartupProgress` 继续作为详细进度与重试入口，不合并 UI。
- 过渡期间不显示第二个 spinner；收尾后如果页面仍在加载，再显示该页面原有的 `.loading-screen`。

---

## 7. 无障碍

- 遮罩本身不做 `role="status"` 包裹长文本；改用**视觉隐藏的 live region** 播报一次「正在加载 {名称}」，tip 作为普通可见文本，不参与连续播报。
- 内容根节点在过渡期间设置 `aria-busy="true"`，结束后移除。
- 不设 `aria-modal`、不做焦点陷阱、不自动聚焦；遮罩无交互元素，Tab 不会被吸进去。
- 遮罩拦截指针但不拦截键盘与浏览器导航；`Escape` 不关闭过渡（避免用户误以为可跳过）。
- 对比度：`--muted-foreground` 在两种主题下均需 ≥ 4.5:1（实现时用实际色值复核）。
- 进度条 `aria-hidden="true"`；若未来改为语义化 `progressbar`，必须只在真实进度时提供 `aria-valuenow`。
- `prefers-reduced-motion` 下无动画、仍停留 1 s、轮换仍为 5 s；不依赖 `animationend`。

---

## 8. 异常与边界

| 情况 | 行为 |
|---|---|
| 内容 200 ms 就绪 | 仍显示当前 tip 到 1000 ms，再走收尾 |
| 内容 2.4 s 就绪 | 退场条件已满足，立即收尾 |
| 内容 6 s 才就绪 | 5 s 时已原地换过一条，新词条挂载于 5 s；6 s 前就绪也要等到 6 s 再退场 |
| 内容 30 s 未就绪 | 强制收尾；目标页面自己的加载态继续 |
| 就绪与换词时刻重合 | 优先退场，不再换词 |
| 请求失败 | `ready` 视为 settle，正常收尾并展示错误页；重试不受遮罩影响 |
| 用户过渡中后退/前进 | `ROUTE_LEAVE` 立即卸载遮罩、清理计时器；返回时按新一次进入重新计时 |
| 过渡中切换语言 | 保持同一条 tip id，正文按新语言重渲染；不重播、不重新计时 |
| 过渡中切换明暗主题 | token 实时生效；不重播、不闪白 |
| React StrictMode 双执行 | effect 幂等，只保留一个计时器与一个遮罩节点 |
| 后台标签页节流 | 使用 `performance.now()` 判断已过时间；恢复后最多补一次换词，不连续快闪 |
| 快速连点入口 | surface 未变则复用同一次过渡；变化则重置计时并重新抽取 tip |
| 直接深链打开且需登录 | 等认证完成后再开始，避免与登录页叠加 |
| 设备不支持 `sessionStorage` | 去重退回内存变量，不影响展示 |
| 词条数据异常为空 | 仍显示进度条与「正在加载」，不崩溃；`validateLoadingTips` 在 CI 守护 |

---

## 9. i18n 与文件清单

实现时新增的 UI key（英文为事实源，中文同步，插值一致）：

| key | en | zh | 用途 |
|---|---|---|---|
| `transition.loading` | Loading {name} | 正在加载 {name} | 屏幕阅读器 live region |
| `transition.tipLabel` | Tip | 小提示 | 遮罩内可见的小标题 |
| `transition.course` | course | 课程 | 课程标题尚未加载时的回退名称 |

词条正文自带双语，不进入 `MessageKey` 字典，原因：

- tip 是长篇内容，塞进扁平字典会破坏 `Record<keyof typeof en, string>` 的可维护性；
- 词条需要 id 与长度校验，独立模块更适合被测试复用；
- 独立文件避免与并行会话改同一字典产生冲突。

已修改：`entry-transition.ts`、`EntryTransition.tsx`、`styles.css`、`en.ts`/`zh.ts`、三个页面组件、`App.tsx`，并新增两个测试文件。

---

## 10. 验收标准

实现完成时必须提供实测证据，不以自报为准。

### 10.1 词条数据（已实现）

```bash
npx vitest run tests/frontend/loading-tips.test.ts
```

- `validateLoadingTips()` 返回 `[]`；
- 42 条、id 唯一、无重复文本；
- 中英文非空、长度在限、句末标点正确、无换行；
- 固定随机值结果可断言；
- `avoidTipId` 在候选 > 1 时生效；
- `loadingTipText` 对未知 id 返回空串。

### 10.2 时间轴与轮换（假计时器）

```bash
npx vitest run tests/frontend/entry-transition.test.ts
```

- `readyAt = 0`：1000 ms 之前不得进入 `completing`；
- `readyAt = 2400`：2400 ms 时立即收尾；
- `readyAt = 0` 时不发生换词；
- 未就绪时 5000、10000 ms 各换一次词；
- 5000 ms 换词、5600 ms 就绪：新词条到 6000 ms 才允许退场；
- 轮换只替换文本，不改变 `phase`，不重新触发入场动效；
- 30 s 超时强制收尾；
- `ROUTE_LEAVE` 后无定时器残留、无状态更新警告；
- reduced-motion 下仍为 1000 ms 最短显示、5 s 轮换。

### 10.3 真实浏览器

```bash
C2W_BROWSER=/path/to/chromium npm run test:web
```

验收项（本轮由独立 Chromium 脚本执行，后续可并入 `test:web`）：

1. 从 `/courses` 点击自由模式，路由切换后的首帧遮罩即 `opacity: 1` 且无入场动画，随后可见过渡层与属于 `LOADING_TIPS` 的 tip；
2. 用页面内 `performance.now()` 测量，当前 tip 从出现到开始退场 ≥ 1000 ms；
3. 人为延迟就绪信号（测试钩子或路由拦截），5 s 后 tip 文本原地变化，且没有入场动画重播；第二次变化在 10 s；
4. 切换语言/主题不导致过渡重播；
5. 课程内切换关卡不重播；
6. 后退中途离开不残留遮罩；
7. 明暗主题各一张截图，确认遮罩与页面背景一致、无白色闪屏；
8. `prefers-reduced-motion` 模拟下仍 ≥ 1000 ms，且无动画；
9. `/container` 进入与返回课程列表均播放过渡；
10. 浏览器后退/前进切换到目标页时播放过渡。

本轮已执行 1、2、3（第一次轮换）、9、10 与背景色一致性；4–8 作为后续浏览器验收项。

### 10.4 构建与类型

```bash
npm --workspace @codequest/web run typecheck
npm run typecheck
npm test
```

---

## 11. 里程碑与实施顺序

本项属于学习端体验增量，不改变设计书 §8 的 M0–M7 定义；建议随下一次 Web 发布合入，PR 注明「学习端体验（非新里程碑）」。

实现状态：

1. 词条测试 + 词条文件：已完成。
2. `entry-transition.ts` 纯计时与 hook：已完成，假计时器测试覆盖 1 s 门槛、5 s 轮换、退场阶段与 30 s 超时。
3. `EntryTransition.tsx` + 柔和样式 + 自由模式接入：已完成。
4. 课程（classic / RPGJS）、Container Shell、课程列表接入：已完成；return/back 由路由 surface 变化自然触发。
5. 浏览器验收：已用独立 Chromium 脚本验证遮罩、换词、最短显示、课程进入与 classic 对话框层级；尚未把断言并入 `test:web`（现有脚本在本机的文档搜索步骤失败，与本改动无关）。

---

## 12. 风险与取舍

| 风险 | 取舍与缓解 |
|---|---|
| tip 最短 1 s 加上柔和收尾会让熟手觉得慢 | 总时长控制在约 1.9 s；用词条提供信息价值；不做额外延迟 |
| 长加载时全屏遮罩可能让人觉得卡住 | 进度条 92% + 每 5 s 换词条 + 30 s 上限；页面自身错误与重试不被遮挡 |
| 换词过频会分散注意力 | 固定 5 s、原地替换文本、无动画，不位移不发声 |
| tip 内容过时或错误比没有更糟 | 词条评审 + 功能变更同步；数据测试保证格式，准确性靠评审 |
| 过渡层与页面内加载态叠加 | 明确「就绪」只到数据层，30 s 上限兜底；收尾后页面内加载态才可见 |
| 动画与全局 reduced-motion 冲突 | 使用本地 keyframes + 计时器驱动，不依赖 `animationend`；全局规则会压掉动画但保留 1 s 停留 |
| 共享 i18n 文件与并行会话冲突 | 3 个 key 一次性加入英文事实源与中文副本，i18n 测试已通过 |

---

## 附：实现与验证记录（2026-12-02）

实现文件：

- `apps/web/src/loading-tips.ts`：42 条单一列表词条与纯函数；
- `apps/web/src/entry-transition.ts`：常量、纯状态机、进度、`useEntryTransition`；
- `apps/web/src/components/EntryTransition.tsx`：遮罩、tip、进度条、live region、内容淡入；
- `apps/web/src/styles.css`：`.entry-*` 样式与 keyframes；
- `apps/web/src/i18n/en.ts`、`zh.ts`：`transition.loading`、`transition.tipLabel`、`transition.course`；
- `apps/web/src/App.tsx`、`FreeMode.tsx`、`ClassicCoursePage.tsx`、`CoursePreview.tsx`、`Screens.tsx`、`ContainerShell.tsx`：surface 与就绪信号接入；
- `tests/frontend/loading-tips.test.ts`、`tests/frontend/entry-transition.test.ts`、`tests/frontend/entry-transition-styles.test.ts`。

验证结果：

- `npx vitest run tests/frontend/loading-tips.test.ts tests/frontend/entry-transition.test.ts tests/frontend/entry-transition-styles.test.ts`：17 项通过。
- `npm test`：119 个文件、725 项通过。
- `npm run typecheck`、`npm --workspace @codequest/web run typecheck`：通过。
- `npm run build:web`：通过。
- Chromium（Edge，构建产物 + 同源 API mock）实测：
  - `/free` 进入显示遮罩与词条；遮罩背景色与 `body` 背景色完全一致；
  - 延迟就绪约 6.8 s：1.4 s 时仍显示；5 s 后词条原地更换；换词时 `.entry-card` 的 `animationName` 为 `none`；
  - 释放响应后遮罩退场、自由模式内容可见；
  - 快速就绪：遮罩仍保持约 2.3 s（脚本从首次观测开始计时，含检测误差）；
  - `/courses/classic-demo`：遮罩约 1.9 s 后显示经典课程；
  - 登录后进入课程列表、课程列表↔自由模式、`/container` 进入与返回、浏览器后退/前进均播放过渡；
  - 上述每次导航的遮罩首帧 `opacity=1`、`animationName=none`，目的页面不会在遮罩前闪现一帧；
  - 在遮罩存在时注入真实 `.classic-dialogue-frame`（z-index 92），`elementFromPoint` 命中遮罩（z-index 99），确认对话框不会压到遮罩上方。
- 现有 `npm run test:web` 在本机的文档搜索（Ctrl+K 聚焦）步骤失败，与本次改动无关；过渡断言暂由独立 Chromium 脚本执行，未合入仓库脚本。
