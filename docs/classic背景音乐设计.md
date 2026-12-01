# classic 课程播放器背景音乐设计

> 状态：**设计提案，尚未实现**。日期：2026-12-01。
> 范围：只设计 classic 按关课程播放器的背景音乐（BGM），不实现 RPGJS 事件块 BGM，不修改产品代码、课程样例、数据库迁移或构建脚本，不执行构建/测试，不提交。
> 关联文档：[编程学习系统设计书](编程学习系统设计书.md) §2.6、[按关挑战课程设计](按关挑战课程设计.md)。

## 0. 结论摘要

1. BGM 是**课程播放器页面级氛围音乐**，不是对话组件的私有音效；同一时刻全页只允许一个 BGM 控制器。
2. 背景音乐配置放在三个已有层级：`classic/course.json` 的课程默认、`classic/levels/<id>.json` 的关卡覆盖、`classic/dialogues/<id>.json` 的对话覆盖。首版不做节点级 `music` 指令、播放列表或随机播放。
3. 覆盖关系固定为 **对话 > 关卡 > 课程**；`action: "stop"` 表示显式静音并压制上级默认，缺省（没有 `music` 字段）才表示继承。
4. 对话音乐是临时的：对话结束或关闭后回到关卡/课程底乐；同一 `mediaId` 连续生效时**不重启、不回卷**，只做淡入淡出。
5. 浏览器自动播放策略必须尊重：页面加载后不自动出声；首次 **pointerdown 或 Enter/Space** 后才尝试播放，失败则显示“点击开启音乐”，不循环重试。
6. 播放器提供用户级“背景音乐开关 + 音量 + 当前曲目”控制，偏好只存本机 `localStorage`，不进入 D1、进度、attempt/completion，也不影响判题和解锁。
7. 语音行播放时 BGM 自动压低（ducking）；语音结束或失败后恢复。语音与 BGM 使用不同的 `HTMLAudioElement`。
8. BGM 只允许课程包内 `sounds/` 音频，沿用 `media-id`、许可登记、鉴权和 `/courses/:id/files/*` 路由；不引入第三方热链、CDN 或服务端音频处理。BGM 出错不影响课程继续。
9. 媒体采用**两种表示**：
   - **编辑器本地、导入/导出、预览**使用自包含 JSON，媒体仍是 `data:` URL；
   - **发布**时把 `media/`、`sounds/` 从包中拆出，按 `sha256` 以二进制写入 R2 `CQ_CONTENT`（复用 `blob/<sha256>`），发布包只保留文本文件和媒体清单；学习端按路径逐文件下发，读回/导出时再重建 data URL。
   这样 BGM 不再挤占 1.5 MB 文本包，也不再导致每次媒体请求重读整包。
10. 新的预算：**文本包 ≤ 1.5 MB、单媒体 ≤ 2 MiB、课程媒体合计 ≤ 16 MiB**；BGM 建议 ≤ 320 KiB、超过 512 KiB 警告。BGM 仍会放大两个编辑器问题：草稿媒体全在 `localStorage`、预览每次编辑重发 data URL；因此“草稿媒体 IndexedDB”和“预览媒体增量”仍是前置项，另新增“发布媒体上传/去重/读回重建”工作包。

## 1. 现状核查与约束

| 现状 | 证据 | 对 BGM 的影响 |
|---|---|---|
| classic 课程/关卡/对话 schema 都是 `.strict()` | `src/lib/classic/format.ts`、`src/lib/classic/dialogue-format.ts` | 新增字段必须同时改服务端、编辑器、预览与测试；旧包没有字段仍合法 |
| 对话已支持 `voiceMediaId` 与 `backgroundMediaId` | `src/lib/classic/dialogue-format.ts` | 音频加载、media-id、语音 ducking 有现成参照，但没有 BGM 字段 |
| 学习端按 media-id 精确解析包内音频 | `apps/web/src/classic-media.ts`、`src/lib/classic/dto.ts` 的 `mediaPaths` | BGM 可直接复用；不得退化为逐个扩展名探测 |
| classic 媒体当前以 data URL 同时存在于草稿与发布包 | `apps/editor/src/classic/media.ts`、`apps/editor/src/classic/serialize.ts` | 本设计保留本地/导入/导出的 data URL，只把发布链路改为媒体分离 |
| 发布包当前连媒体一起算 1.5 MB 硬上限 | `src/lib/course.ts` 的 `MAX_COURSE_PACK_BYTES = 1_500_000`、`assertCoursePackSize` | 拆分后文本与媒体分别计费；BGM 不再挤占对话/判题文本 |
| 编辑器上传单文件上限 2 MiB | `apps/editor/src/components/classic/ClassicMediaUploadDialog.tsx` | 可继续作为单媒体硬限；发布前按“文本 / 媒体 / 合计”三项预检 |
| 已有 RPGJS 内容寻址媒体基础设施 | `media_assets`、`blob/<sha256>`、`POST /api/v1/editor/media`、`GET /api/v1/editor/courses/:id/media/:sha` | classic 复用同一 R2 前缀和 sha 去重，避免另造一套 blob 存储 |
| 编辑器打开已发布 classic 课程依赖整包 data URL | `GET /api/v1/editor/courses/:id`、`classicDocumentFromFiles` | 拆分后该接口要返回媒体清单，编辑器逐项取回并重建 data URL |
| classic 草稿整体存 `localStorage` | `apps/editor/src/storage/classic-draft.ts` | 发布分离不改变本地配额问题；BGM 仍需 IndexedDB 迁移或严格上限 |
| 编辑器学生预览每次文档变化都 `postMessage` 整包 | `apps/editor/src/components/classic/ClassicPreview.tsx` | 音频字节会被反复复制，必须做媒体增量 |
| 学习端 CSP 允许 `media-src 'self' data: blob:` | `src/index.ts` | 包内音频、预览 data URL 都可播放，不需要放宽 CSP |
| 服务端媒体 MIME 只覆盖 mp3/ogg/wav | `src/routes/courses.ts` 的 `MEDIA_MIMES` | 客户端虽接受 m4a/webm，但服务端会返回 `application/octet-stream`；首版应统一或排除 |
| RPGJS 事件 runtime 已有 `bgm` 块 | `packages/event-runtime`、`apps/editor/src/model/event-blocks.ts` | 不复用其执行器；classic 是 React 页面，不能引入 RPGJS/Canvas 运行时 |
| 现有 classic 设计明确“MVP 不要求音频” | `docs/按关挑战课程设计.md` §4.2 | 本提案是对该句的增量扩展，需要更新设计文档状态 |

## 2. 目标与非目标

### 2.1 目标

- 课程作者可以声明：整门课的默认 BGM、单关覆盖、单段对话覆盖。
- 学员在选关、对话、判题、结语之间切换时，音乐平滑过渡，不出现突然切断或重复起播。
- 学员可以随时关闭音乐、调节音量，并看到当前曲目和来源。
- 语音播放时自动压低 BGM，语音结束后恢复。
- 编辑器可以试听、清除、继承和发布 BGM；学生预览与正式播放器行为一致。
- 所有 BGM 文件都经过许可、包内路径、音频类型三项校验；BGM 不改变判题、进度、解锁和 sealed 边界。

### 2.2 非目标

- 不做音效（SFX）、环境音多层混音、3D/定位音频、动态音乐分段、随机播放列表。
- 不做对话节点级 `music`/`sfx` 指令；首版只支持课程、关卡、对话三个作用域。
- 不做歌词、字幕、频谱可视化、均衡器、淡入淡出曲线编辑。
- 不做服务端音频转码、响度归一化、波形分析或版权检测。
- 不把 BGM 配置写入 D1 进度，不做跨设备同步、跨标签页统一播放。
- 不恢复 RPGJS 地图 BGM 或 WebGAL `bgm` 语法。
- 不改变现有 `classic/course.json` 入口、构建/发布、sealed 分流和判题协议。

## 3. 数据模型

### 3.1 统一的 music cue

在 `src/lib/classic/format.ts` 增加一个可复用的 discriminated union：

```ts
export const classicMusicCueSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("play"),
    mediaId: classicMediaIdSchema,
    /** 仅用于播放器展示；缺省时显示媒体 id 的本地化兜底。 */
    title: z.string().min(1).max(120).optional(),
    /** cue 级相对音量，最终与用户音量和 ducking 相乘。 */
    volume: z.number().min(0).max(1).optional(),
    /** 0 表示立即切换；缺省 600。 */
    fadeMs: z.number().int().min(0).max(10_000).optional(),
  }).strict(),
  z.object({
    action: z.literal("stop"),
    fadeMs: z.number().int().min(0).max(10_000).optional(),
  }).strict(),
]);

export type ClassicMusicCue = z.infer<typeof classicMusicCueSchema>;
```

规则：

- `action: "play"` 必须带包内 `mediaId`，不得是 URL、`..`、`sealed/` 或绝对路径（由现有 `classicMediaIdSchema` 与包校验双重保证）。
- `action: "stop"` 不得带 `mediaId`、`title`、`volume`；停止是显式意图，不是“播放空文件”。
- BGM 首版**始终循环**，不提供 `loop: false`；若未来需要一次性 jingle，另加字段并明确结束后的回退规则。
- `volume` 是相对系数，不是绝对增益；0 有效但通常应使用 `stop`。
- `fadeMs` 缺省 600；`stop` 缺省 400。实现层再做一次范围 clamp。
- `title` 只用于 UI，不参与解析、判题或媒体寻址。

### 3.2 三个挂载点

```ts
// classic/course.json
music?: ClassicMusicCue;   // 课程默认底乐

// classic/levels/<id>.json
music?: ClassicMusicCue;   // 关卡覆盖；stop 表示本关压制课程默认

// classic/dialogues/<id>.json
music?: ClassicMusicCue;   // 对话临时覆盖；stop 表示对话期间静音
```

示例：

```json
// classic/course.json
{
  "schemaVersion": 1,
  "courseKind": "classic",
  "id": "classic-demo",
  "music": {
    "action": "play",
    "mediaId": "town_theme",
    "title": "小镇清晨",
    "volume": 0.8,
    "fadeMs": 800
  }
}
```

```json
// classic/levels/l03_max.json
{
  "music": {
    "action": "play",
    "mediaId": "puzzle_theme",
    "title": "思考时间",
    "volume": 0.7
  }
}
```

```json
// classic/dialogues/d03_intro.json
{
  "music": {
    "action": "play",
    "mediaId": "mentor_theme",
    "title": "导师登场",
    "fadeMs": 300
  }
}
```

```json
// 只想在对话中保持安静，对话结束后回到关卡底乐
{
  "music": { "action": "stop", "fadeMs": 300 }
}
```

### 3.3 为什么不做播放列表/独立音乐注册表

- 媒体本身已经是课程包内的稳定 `media-id`，再建一层 track 注册表只会增加 ID、重命名和删除的同步成本。
- 首版只有三个作用域，每个作用域只允许一个 cue，足够表达“默认曲、关卡曲、剧情曲”。
- 播放列表、随机、章节曲目留给未来的 `music` 扩展；首版 schema 不预留 `tracks` 数组，避免出现无法发布的半成品字段。

## 4. 覆盖关系与生命周期

### 4.1 生效规则

按优先级从高到低：

| 优先级 | 作用域 | 何时生效 |
|---|---|---|
| 1 | 当前挂载的对话 `dialogues[intro/outro].music` | 对话组件打开期间；编辑器“播放剧情”覆盖同样按对话处理 |
| 2 | 当前关卡 `levels[current].music` | 关卡详情已加载、没有对话覆盖、或对话已结束 |
| 3 | 课程 `course.music` | 没有关卡覆盖、没有对话覆盖时的底乐 |
| 4 | 无 | 以上都缺省，或最高优先级是 `stop` |

伪代码：

```ts
function resolveClassicMusic(input: {
  course?: ClassicMusicCue;
  level?: ClassicMusicCue;
  dialogue?: ClassicMusicCue;
  userEnabled: boolean;
}): ClassicMusicCue | null {
  if (!input.userEnabled) return null;
  // 只取第一个“声明了”的作用域；stop 也是声明，会压制更低优先级。
  const cue = [input.dialogue, input.level, input.course].find((item) => item !== undefined);
  return cue && cue.action === "play" ? cue : null;
}
```

关键语义：

- **缺省 = 继承**。关卡没有 `music` 时使用课程默认；对话没有 `music` 时使用关卡或课程。
- **`stop` = 压制**。关卡 `stop` 会压掉课程默认；对话 `stop` 会压掉关卡和课程。对话结束后重新计算，底乐恢复。
- **对话音乐是临时的**。intro outro、事件流预览覆盖都只在对应组件挂载期间生效；组件卸载后回到关卡/课程底乐。
- **同一曲目不重启**。只要解析后的 `mediaId` 不变，切换作用域、切换关卡、重新渲染都只更新标题/音量，不重置 `currentTime`。
- **曲目变化才淡化**。`mediaId` 改变时先淡出当前曲，再换源淡入；`stop` 只淡出。
- **关卡切换先解除旧对话**。切关时对话组件卸载，旧对话音乐不会泄漏到新关。

### 4.2 场景时序

```mermaid
sequenceDiagram
  participant U as 学员
  participant P as ClassicCoursePage
  participant M as ClassicMusicController
  participant D as 对话播放器
  U->>P: 打开课程/首次 pointerdown
  P->>M: unlock()
  M-->>U: 课程 BGM 淡入
  U->>P: 选择关卡
  P->>M: level.music 或 course.music
  alt 同曲目
    M-->>U: 继续播放，不重置
  else 不同曲目
    M-->>U: 淡出旧曲 → 淡入新曲
  end
  P->>D: 挂载 intro 对话
  D->>M: dialogue.music
  M-->>U: 对话开始前切换/压低
  D->>M: voicePlaying=true
  M-->>U: 语音期间 duck 到 35%
  D->>M: voicePlaying=false
  M-->>U: 语音结束恢复
  D->>P: onComplete
  P->>M: 解除对话覆盖，回到关卡底乐
```

### 4.3 状态机

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Blocked: 有 cue 但未获得用户手势
  Blocked --> Loading: 首次 pointerdown / Enter / Space
  Loading --> Playing: play() 成功
  Loading --> Blocked: NotAllowedError
  Loading --> Unavailable: 解码/加载/类型错误
  Playing --> Fading: 曲目变化或 stop
  Fading --> Loading: 换源
  Fading --> Paused: 用户关闭或 stop
  Playing --> Paused: 用户关闭
  Paused --> Loading: 用户重新开启且已有手势
  Unavailable --> Idle: 作者移除 cue 或换关
```

对外状态建议：

```ts
type ClassicMusicStatus =
  | "idle"        // 没有可播放 cue
  | "blocked"     // 有 cue，等待用户手势
  | "loading"     // 正在加载/切换
  | "playing"
  | "paused"      // 用户关闭
  | "unavailable"; // 文件缺失、解码失败或网络错误

interface ClassicMusicState {
  status: ClassicMusicStatus;
  mediaId?: string;
  title?: string;
  source?: "course" | "level" | "dialogue";
  /** 用户可调音量，0..1；不是最终 duck 后的值。 */
  userVolume: number;
  ducked: boolean;
}
```

## 5. 播放实现

### 5.1 单一控制器

- `ClassicCoursePage` 顶部挂载一个 `useClassicMusic`（或等价的 `ClassicMusicController`），不放在对话组件内部。
- 对话组件只上报“当前是否在播放语音”，不拥有 BGM。
- 同一时刻只创建一个 `HTMLAudioElement`；不在每次 React 渲染时 `new Audio()`。
- 卸载课程页、离开路由、切换课程时：停止、清空 `src`、移除事件监听、取消淡变计时器。

建议接口：

```ts
interface UseClassicMusicOptions {
  courseId: string;
  courseVersion: string;
  courseMusic?: ClassicMusicCue;
  levelMusic?: ClassicMusicCue;
  dialogueMusic?: ClassicMusicCue;
  media?: Record<string, string[]>;
  mediaUrls?: { audio: Record<string, string[]> }; // 编辑器 iframe 预览
  voicePlaying: boolean;
}

interface UseClassicMusicResult {
  state: ClassicMusicState;
  enabled: boolean;
  volume: number;
  setEnabled(value: boolean): void;
  setVolume(value: number): void;
  /** 用户点击音乐按钮或首次手势时调用。 */
  unlock(): void;
}
```

### 5.2 音频元素与切换算法

```ts
audio.loop = true;          // BGM 始终循环
audio.preload = "auto";
audio.volume = 0;           // 淡入前为 0
```

切换步骤：

1. 解析目标 cue；没有目标或 `stop`：淡出到 0，`pause()`，保留媒体 id 供调试。
2. 目标 `mediaId` 与当前相同：只更新目标音量/标题/来源，不换源。
3. 目标不同且已解锁：淡出当前曲（`fadeMs`）→ `pause()` → 设置新 `src` → `load()` → `play()` → 淡入。
4. 淡入/淡出期间又有新目标：取消旧 ramp，从当前 `audio.volume` 继续向新目标过渡，避免跳变。
5. `play()` 被拒绝：
   - `NotAllowedError` / `SecurityError`：进入 `blocked`，等待用户手势；不自动重试。
   - 其他错误：尝试同一 `mediaId` 的候选路径；全部失败进入 `unavailable`，不阻塞页面。
6. `visibilitychange` 为 hidden：暂停并记住“用户意图是播放”；回到 visible 时，如果仍应播放且已解锁，再 `play()`；再次被拒绝则回到 `blocked`。
7. 页面卸载：`pause()`、`audio.src = ""`、`audio.load()`，避免后台残留。

首版采用**单元素淡化切换**（淡出 → 换源 → 淡入），不做双元素重叠交叉淡化；总时长约为 2 × `fadeMs`。这样只有一个网络流和一个音量源，行为可预测。

### 5.3 音量模型

```ts
const USER_VOLUME_DEFAULT = 0.6;
const CUE_VOLUME_DEFAULT = 1;
const DUCK_FACTOR = 0.35;
const DUCK_FADE_MS = 150;

const target = clamp(userVolume * (cue.volume ?? CUE_VOLUME_DEFAULT) * (voicePlaying ? DUCK_FACTOR : 1), 0, 1);
```

- 用户音量是主控制；cue 音量是作者相对调整；duck 是临时的语音避让。
- 用户音量 0 与关闭开关不同：0 仍保留“正在播放”状态和当前曲目，关闭开关会暂停。
- 语音开始时 duck，语音结束/出错/跳过时恢复；语音与 BGM 不共用 `Audio` 对象。
- 不自动做响度归一化；作者应在外部把音频压到一致听感。

### 5.4 自动播放与用户手势

- 初始 `enabled` 默认 `true`，但 `unlocked=false`。**页面加载后绝不自动出声。**
- 在课程页根节点监听一次捕获阶段的 `pointerdown`，以及 `keydown` 的 `Enter`/`Space`；首次触发时调用 `unlock()`。
- 只监听一次；后续由用户显式点击音乐控制或浏览器策略决定。
- `unlock()` 直接调用当前目标曲的 `play()`；成功则淡入，失败按 §5.2 处理。首次 `play()` 必须在用户手势的同步调用栈内完成：先把 `audio.src` 设为精确直链再 `play()`，**不得先 `await` 音频 fetch/Blob 缓存**，否则 Chromium 可能丢失用户激活并把首次播放判为 blocked；Blob 缓存只用于后续切曲。
- 不监听 `scroll`、`mousemove` 作为解锁手势；它们不应当触发声音。
- 如果用户把开关关闭，首次手势也不应播放；重新打开开关时，点击本身是手势，可立即尝试。
- 控制按钮在 `blocked` 状态显示“点击开启音乐”，而不是假装正在播放。

### 5.5 音频缓存与网络

- 正式学习端：BGM 通过 `/api/v1/courses/:id/files/sounds/...?v=<courseVersion>` 鉴权路由加载。发布媒体已按 sha 存入 R2，文件路由不再读取整包。
- URL 带课程版本：同一路径在重新发布后会变化，因此可安全使用 `ETag: "<sha256>"`、`Cache-Control: private, max-age=31536000, immutable`；支持 `If-None-Match` 返回 304。未带 `v` 的旧 URL 退回 `private, no-cache`，仍可播放但不做长缓存。
- 浏览器 HTTP 缓存是首版主缓存；同一个 `courseVersion + path` 切关、切对话、重播都不再下载。学习端不额外做 Blob 缓存，除非后续发现浏览器缓存被禁用。
- 预览 iframe 使用编辑器传入的 `data:` URL，不发起网络请求；学习端预览构造器必须把 `course.music` 复制进 `ClassicPreviewData.course`、把 `level.music` 复制进每个 `ClassicLevelDetail.level`，对话对象已原样携带 `music`。
- 不使用 Service Worker；不把音频写进 IndexedDB。鉴权媒体只由浏览器私有 HTTP 缓存持有，登出或换账号时依赖 `private` 指令与页面刷新。
- 若媒体路由失败，回退为直接给 `audio.src` 赋值；再失败才进入 `unavailable`。
- 候选路径只使用服务端 `mediaPaths` 给出的精确路径；没有映射时才使用现有扩展名探测兼容旧服务端。
- 旧课程（媒体仍在包内）继续走原 `/files/*` 内嵌解码路径，响应保持 `private, no-store`，不做长缓存。

### 5.6 语音 ducking 的接线

`@codequest/classic-dialogue-ui` 的语音播放器增加一个只读回调：

```ts
interface ClassicDialoguePlayerProps {
  // ...
  onVoicePlaybackChange?: (playing: boolean) => void;
}
```

- `voiceMediaId` 变化时开始播放，成功后回调 `true`；`pause`、`ended`、`error`、组件卸载、切换到下一行时回调 `false`。
- 学习端包装组件把回调接到 `ClassicCoursePage` 的 `voicePlaying` 状态。
- 同一时刻只有一条语音；不需要计数。但实现仍应使用幂等赋值，避免重复 `false` 造成多余 ramp。
- 语音候选全部失败时不 duck，也不弹错误；BGM 正常播放。

## 6. 学习端 UI

### 6.1 放置位置

- 在 `page-head-row` 的操作区增加“音乐”按钮，位于“目录”和“返回”之间；正式学习端与 iframe 预览共用同一个播放器。
- 桌面显示图标 + 短文本；窄屏可只显示图标，但必须有 `aria-label` 与 `title`。
- 控制是页面级常驻控件，不放在对话卡片内，也不随对话关闭而消失。

### 6.2 状态与图标

| 状态 | 图标 | 文案/行为 |
|---|---|---|
| `idle` | `VolumeX` | “本课程暂无背景音乐”，仍可打开面板查看音量 |
| `blocked` | `VolumeX` + 提示点 | “点击开启音乐”；点击按钮即尝试 `unlock()` |
| `loading` | `Loader`/`Music2` | “正在准备音乐…”；不显示虚假进度 |
| `playing` | `Music2` | “背景音乐”；面板显示当前曲目 |
| `paused` | `VolumeX` | “背景音乐已关闭”；再次打开时尝试播放 |
| `unavailable` | `VolumeX` | “音乐暂不可用”；课程继续，不阻塞判题 |

### 6.3 弹出面板

点击按钮打开非模态弹出面板（锚定按钮，小屏可变为底部浮层）：

- **开关**：背景音乐开/关，`role="switch"` 或 `aria-pressed`。
- **音量**：`input[type=range]`，0–100，步进 5；显示当前百分比；`aria-label` 本地化。
- **当前曲目**：`title` 或本地化兜底；下方小字显示来源“课程/关卡/对话”。
- **提示**：`blocked` 时说明“浏览器需要一次点击才能开始播放”；`unavailable` 时说明“请联系课程作者检查音频文件”。
- **关闭**：Escape、点击外部、再次点击按钮；关闭后焦点回到按钮。
- 不提供“上一首/下一首”，因为首版没有播放列表。

### 6.4 首次进入与持久化

- 不弹欢迎式模态；只用按钮状态和 `title` 提示。
- `localStorage` 键：`codequest:classic:music:v1`，值：

```json
{ "enabled": true, "volume": 0.6 }
```

- 读取时做运行时校验与 clamp；损坏或不可用时回退默认值，不抛出。
- 偏好是设备级，不按课程/用户分键；同一浏览器切换课程保持音量与开关。
- 不把偏好写进 `ProgressData`、URL、attempt 请求或对话轨迹。
- 可选增强：监听 `storage` 事件同步其他标签页的开关/音量；首版不要求跨标签页暂停/互斥。

### 6.5 可访问性、响应式与 i18n

- 按钮、开关、滑杆都有可见焦点；焦点样式沿用现有令牌。
- 图标装饰 `aria-hidden="true"`；按钮有动态 `aria-label`（“背景音乐，正在播放：…”、“背景音乐，已关闭”）。
- 不用颜色单独表达状态；暂停/不可用同时有文本。
- 当前曲目变化不放进 `aria-live`，避免每次切关都朗读；仅在用户打开面板时读取。
- 窄屏目录抽屉打开时，音乐面板不应与抽屉焦点陷阱冲突；音乐按钮在头部，抽屉打开时不可聚焦。
- 不因 `prefers-reduced-motion` 关闭音乐；该偏好只影响动画。若未来有“减少声音”设置，单独做。
- 所有新增 UI 文案同时补 `apps/web/src/i18n/en.ts` 与 `zh.ts`，英文键为事实源。

建议键：

```text
classic.music
classic.musicOn
classic.musicOff
classic.musicEnable
classic.musicBlocked
classic.musicVolume
classic.musicNowPlaying
classic.musicSource.course
classic.musicSource.level
classic.musicSource.dialogue
classic.musicUnavailable
classic.musicNone
classic.musicPreparing
```

## 7. 编辑器

### 7.1 三个表单入口

复用同一个 `MusicCueField` 组件，分别放在：

- `CoursePanel`：课程默认音乐；模式为“无 / 播放 / 停止”。
- `LevelPanel`：关卡覆盖；模式为“继承课程 / 播放 / 停止”。
- `DialoguePanel`：对话覆盖；模式为“继承上级 / 播放 / 停止”。

字段：

- **模式**：`inherit`（删除 `music` 字段）/ `play` / `stop`。
- **曲目**：从 `doc.files` 的 `sounds/` 音频 media-id 中选择；显示文件名、格式、大小。没有音频时提供“上传音频”按钮。
- **显示标题**：可选，最多 120 字符。
- **音量**：0–100 的 cue 相对音量，默认 100。
- **淡化**：0–10000 ms，默认 600；`stop` 默认 400。
- **试听/停止**：显式按钮，不得自动播放；同一时刻只允许一个试听；切换选择或卸载时停止。
- **问题提示**：引用的 `mediaId` 不存在、不是音频、缺少许可时显示 issue，并阻止发布。

`updateCourse` / `updateLevel` / `updateDialogue` 已经支持 patch；BGM 只需扩展 patch 类型与 UI，不需要新的文档存储结构。

### 7.2 资源管理器与上传

- `ClassicExplorer` 的音频条目增加显式“试听/停止”按钮；图标沿用 `Music2`。
- 上传仍走 `ClassicMediaUploadDialog`，音频写入 `sounds/<id>.<ext>`，本地草稿里是 data URL，并生成 `licenses/*.json`。
- 上传前增加“BGM 预算”提示：
  - 推荐单曲 ≤ 320 KiB（压缩后）。
  - 超过 512 KiB 显示警告。
  - 单文件硬限沿用 2 MiB；课程媒体合计接近 16 MiB 时阻止继续上传。
- 发布预检按**文本 / 媒体 / 合计**分别显示：
  - 文本包 `JSON.stringify(textPack)` 接近 1.5 MB → 错误；
  - 媒体数量、总字节、去重后字节、预计上传数；
  - BGM 单曲与总量警告；
  - 缺少许可、媒体类型不在白名单、媒体未上传 → 错误。
- 上传对话框应限制或提示首版支持的格式：MP3（推荐）、OGG、WAV；首版在 classic 上传/校验中拒绝 M4A/WebM，避免与 `MEDIA_MIMES` 和浏览器矩阵不一致。
- 不把音频复制成多份；同一 `mediaId` 可被多个 cue 引用。发布时按 `sha256` 去重，同字节只上传一个 blob。
- 删除媒体时不做隐式改写；由校验器报 `E_MEDIA_NOT_FOUND`，作者显式修改或删除引用。

### 7.3 学生预览

编辑器学生预览是 iframe 中的真实播放器，因此 BGM 行为应与正式学习端一致。需要处理两个额外问题：

1. **自动播放**：父窗口的点击不一定传递给 iframe。预览 iframe 初始会处于 `blocked`，教师需要在 iframe 内点击一次音乐按钮或任意关卡；这是浏览器的正常限制，编辑器不得伪造用户手势。
2. **媒体传输**：预览仍然是本地自包含 JSON，`ClassicPreview` 每次文档变化都发送整包，包括所有 data URL。发布媒体分离不会改变预览协议；BGM 仍会放大消息体积，详见 §8。

### 7.4 调试信息

- 编辑器试听只播放本地草稿字节，不请求已发布课程文件。
- 预览面板不显示内部音量/duck 数值；教师只需要听到效果。
- 可在“校验”页显示音频数量、总解码大小、按 sha 去重后的上传字节、文本包体与超限警告；不再显示“Base64 包体增量”作为发布预算，因为发布已分离媒体。

## 8. 预览媒体增量协议（BGM 前置项）

### 8.1 问题

`ClassicPreview.sendDocument()` 目前把 `serializeClassic(doc)` 的完整 `files`（含所有媒体 data URL）通过 `postMessage` 发给 iframe；`files` 的 `useMemo` 随任何编辑变化，导致每次敲字都复制全部音频字节。

### 8.2 提议

把预览协议升为 2，拆分文本与媒体：

```ts
export const CLASSIC_PREVIEW_VERSION = 2;

export interface ClassicPreviewDocumentMessage {
  type: typeof CLASSIC_PREVIEW_DOCUMENT;
  v: typeof CLASSIC_PREVIEW_VERSION;
  /** classic/*.json、challenges、judges、licenses 等文本文件。 */
  files: Record<string, string>;
  /** 首次/重载发送全量；之后只发送新增或内容变化的媒体。 */
  media?: Record<string, string>;
  /** 本轮被删除的媒体路径。 */
  mediaRemoved?: string[];
  levelId?: string;
  dialogueId?: string;
  dialogueRun?: number;
}
```

- 编辑器维护 `lastSentMedia: Map<path, dataUrl>`；每次发送用路径比较内容，只发变化项。
- iframe 维护 `mediaByPath`；`ready`、iframe reload、课程切换时清空并请求全量。
- 学习端把 `files + mediaByPath` 合并后再 `parseClassicPreviewPack`，现有解析器无需识别协议细节。
- 协议版本升级需先部署学习端；旧 iframe 会忽略 v2 消息，编辑器应显示“预览需要刷新/升级”而不是空白。
- 若不想升版本，也可在 v1 中把 `files` 限定为文本、把 `media` 作为可选扩展字段；旧学习端会缺少音频但仍能预览文本。实现前需二选一并写入协议测试。

### 8.3 验收

- 修改一句对话文本不会重发音频字节。
- 上传/替换/删除一首 BGM 时，iframe 只收到对应的新增/删除项。
- iframe 重载后能恢复全部媒体。
- 消息大小以“本地自包含草稿 ≤ 1.5 MB”为可控目标；超过时编辑器提示“预览可能变慢，建议压缩媒体”。发布媒体分离不改变预览消息，仍按此预算。

## 9. 草稿媒体存储（BGM 前置项）

### 9.1 问题

`apps/editor/src/storage/classic-draft.ts` 把整个 `ClassicDocument`（含媒体 data URL）写入 `localStorage`。音频 data URL 会快速消耗约 5 MB 配额，`saveClassicDraft` 失败时只返回 `false`，BGM 很容易触发“保存失败但界面没有明确修复路径”。发布期媒体分离只改变服务端存储，**不改变本地草稿的 data URL 形态**，所以本节仍然成立。

### 9.2 提议

把 classic 草稿媒体迁到 IndexedDB，`localStorage` 只保留索引与文本：

```ts
interface ClassicDraftRecordV3 {
  schema: 3;
  draftId: string;
  document: ClassicDocument; // files 中不含 media/sounds
  ui: ClassicUi;
  savedAt: string;
  mediaStore: "indexeddb";
}

interface ClassicDraftMediaRecord {
  draftId: string;
  path: string;
  dataUrl: string;
}
```

保存：

1. 从 `document.files` 拆出 `media/`、`sounds/`。
2. 在 IndexedDB 事务中 upsert/删除对应媒体记录。
3. 把去掉媒体后的文档写 `localStorage`。
4. IDB 不可用或事务失败：回退到旧 schema 2 整包写入；如果仍超配额，返回失败并提示“移除音频或使用更短的音乐”。

读取：

1. 优先读取 schema 3；从 IDB 合并媒体。
2. 兼容 schema 2 旧草稿；首次保存时迁移。
3. 媒体缺失时保留文本并显示校验错误，不静默删除引用。

列表：

- `listClassicDrafts` 仍只需标题、版本、关卡数等索引信息，不读取媒体。
- 删除草稿时在同一事务中删除其媒体记录。

### 9.3 验收

- 上传 500 KiB 音频后刷新/重开编辑器，曲目与音频仍在。
- 草稿保存失败时有明确提示，不出现“看起来保存了但音频丢失”。
- 旧 schema 2 草稿可打开并在保存时迁移。
- 删除草稿后 IDB 中无残留媒体。

> 若本轮不批准 IndexedDB 迁移，BGM 必须降级为“单曲 ≤ 256 KiB、课程最多一首”的实验功能，并在上传处硬限制；不推荐把已知会撑爆 `localStorage` 的路径直接上线。

## 10. 服务端、API 与媒体存储

### 10.0 改造前现状（2026-12-01 核查）

下面记录的是**本次设计变更前**的实现。它解释为什么必须做发布期媒体分离，不作为目标状态。

classic 的“发布”不是 RPGJS 的 artifact 版本流水线，而是**整包 JSON 覆盖上传**：

| 阶段 | 实际行为 | 证据 |
|---|---|---|
| 编辑器序列化 | `serializeClassic(doc)` 生成 `Record<path, string>`；媒体是完整 `data:audio/...;base64,...`；许可写 `licenses/*.json` | `apps/editor/src/classic/serialize.ts` |
| 上传 | `POST /api/v1/admin/courses`，body 为 `{ pack }` 单个 JSON；无分片、无 multipart、无媒体单独上传 | `apps/editor/src/api.ts` `publishClassicPack` |
| 入口校验 | 文件数 ≤ 500；`assertCoursePackSize` 对 `JSON.stringify(pack)` 计 UTF-8 字节，硬限 1.5 MB；超限直接 413 `PACK_TOO_LARGE` | `src/routes/admin.ts`、`src/lib/course.ts` |
| 结构校验 | `saveCoursePack` → `validatePack` → `assertValidClassicPack`：路径白名单、Zod、许可覆盖、判题引用等 | `src/lib/course.ts`、`src/lib/classic/validate.ts` |
| 存储 | 配置 `CQ_SEALED` 时整包写入 R2 `courses/<courseId>/<version>/<upl>.json`，D1 `pack_json=NULL`；未配置时整包进 D1 `pack_json` | `prepareCoursePackWrite` |
| 版本 | D1 `courses.version` 自增，CAS（`WHERE version = ?`）防并发覆盖；**classic 不创建 `course_versions` 行**，上传成功即视为已发布 | `prepareCoursePackWrite`、`src/routes/editor.ts` 注释 |
| 读取 | classic API → `loadClassicCourse` → `readStoredSourcePack` → `readUploadedPack`：整包从 R2 取回，校验 `bytes` 与 `sha256`，再解析并重新跑完整校验 | `src/lib/classic/store.ts`、`src/routes/courses.ts` |
| 媒体读取 | `/api/v1/courses/:id/files/<path>` → `readStoredPack` 再次取整包并校验 → `publicPack` → `atob` 解 data URL → 二进制响应；MIME 仅按扩展名映射 | `storedFile` |
| 响应缓存 | 文件响应为 `Cache-Control: private, no-store`；BGM 无法依赖浏览器 HTTP 缓存 | `src/routes/courses.ts` |
| 隔离 | `publicPack` 去 `sealed/*` 与 challenge `token`；`/files/*` 对 classic 的 `classic/levels|dialogues`、`challenges/`、`judges/` 直接 403 | `publicPack`、`storedFile` |
| 重发 | 新版本写入新的 `pack_key`，旧 `pack_key` 不删除；媒体不做内容哈希去重 | `prepareCoursePackWrite` 无旧键清理 |

改造前链路的问题清单（本设计逐项解决）：

1. **1.5 MB 是唯一生效的包体上限**；classic 校验器里的“单文件 2 MiB / 总量 24 MiB”在发布链路上永远先被 1.5 MB 拒绝，不能当作可用预算。
2. 音频以 Base64 存在包内，体积膨胀约 4/3 再加 data URL 前缀；一首 1 MiB 的 MP3 会让整包几乎无法再放其他媒体。
3. 每次媒体请求都会重新读取并 SHA-256 校验**整个包**；BGM 让“打开课程页 → 取音频”变成一次全包读取 + Base64 解码，性能不可接受。
4. 重发整包会生成新的 R2 对象且不删旧对象；音频会随每个版本重复占用存储，且没有内容哈希去重。
5. 发布对话框只统计校验错误，不做体积预检；作者只能在最后一步收到 `PACK_TOO_LARGE`。
6. 服务端 `MEDIA_MIMES` 仅覆盖 `mp3/ogg/wav`（`m4a/webm` 会以 `application/octet-stream` 返回），与客户端 `AUDIO_EXTS` 不一致；首版统一收紧为 `mp3/ogg/wav`。

目标设计见 §10.1–§10.7：本地/导入导出继续自包含，发布期分离媒体，读回时重建。

### 10.1 两种表示与数据流

用三种类型把“本地自包含”和“发布分离”彻底分开：

```ts
/** 编辑器本地草稿、导入、导出、预览：自包含，媒体是 data URL。 */
type ClassicFullPack = Record<string, string>;

/** 发布文本包：不含 media/、sounds/；challenges/judges/licenses 等仍是字符串。 */
type ClassicTextPack = Record<string, string>;

/** 发布媒体清单：一条对应一个包内路径。 */
interface ClassicMediaEntry {
  path: string;       // media/x.png / sounds/y.mp3
  mediaId: string;    // 由路径推导，沿用现有 media-id 规则
  sha256: string;     // 内容寻址
  size: number;       // 原始字节数（非 base64）
  mime: string;       // 白名单 MIME
}

interface ClassicStoredContent {
  text: ClassicTextPack;
  media: ClassicMediaEntry[]; // 新发布来自 D1；旧包可能为空
}
```

| 阶段 | 形态 | 是否含媒体字节 |
|---|---|---|
| 编辑器草稿 / 导入 / 导出 / 预览 | `ClassicFullPack`（data URL） | 是 |
| 发布请求 | `ClassicTextPack` + `ClassicMediaEntry[]`，媒体先行上传 | 文本请求否；媒体单独二进制 |
| R2 持久化 | 文本快照 + 内容寻址 blob | 文本/媒体分开 |
| 学习端 DTO | `media: Record<mediaId, string[]>` | 否 |
| 编辑打开已发布课程 | 文本 + 清单 → 逐项取回 → 重建 `ClassicFullPack` | 重建时是 |

- `splitClassicPack(full)`：纯函数，拆出 `text` 与 `media`；媒体解码为 `Uint8Array` 并算 `sha256`。编辑器发布、服务端兼容导入、测试共用。
- `rehydrateClassicPack(stored, readBlob)`：把文本与媒体合并回 data URL，供编辑器打开、导出、CLI 下载使用。
- 学习端永远不接收 data URL，也不接收整包。

### 10.2 发布协议

发布分两步，媒体不进入 JSON data URL。

**A. 媒体上传（内容寻址、幂等）**

```text
HEAD /api/v1/admin/course-media/:sha256      → 200 已存在 / 404 不存在
PUT  /api/v1/admin/course-media/:sha256      → 原始二进制 body
```

- 仅 `requireUser + requireStaff`；`sha256` 必须 64 位小写十六进制。
- body 为原始字节，`Content-Type` 只是提示；服务端按扩展名/清单校验 MIME，并对音频做 magic 检查。
- 硬限：单文件 ≤ 2 MiB；拒绝空 body；校验 `sha256(body) === :sha256`。
- 若 `blob/<sha256>` 已存在：HEAD 核对 size，不重复写；否则写入 `CQ_CONTENT`，metadata 记 `sha256`、`mime`。
- 同一字节跨课程、跨路径、classic/RPGJS 共用同一 blob；重复上传返回 200 而不是新建。
- 上传接口不接收课程 id，也不写 D1；未提交的 blob 允许成为孤儿，由 GC 清理。

**B. 提交发布**

`POST /api/v1/admin/courses` body：

```ts
{
  pack: ClassicTextPack;
  media: Array<{ path: string; sha256: string; size: number; mime: string }>;
}
```

服务端顺序：

1. `pack` 中不得出现 `media/`、`sounds/` 键，也不得出现以 `data:` 开头的值；违者 `CLASSIC_MEDIA_SPLIT_REQUIRED`。
2. `media` 路径唯一、命中 `^(media|sounds)/` 白名单、扩展名/MIME 在允许集合；检查单文件与合计预算。
3. 对每条媒体 `HEAD blob/<sha256>`，核对存在与 size；哈希由内容寻址键保证，可按需抽样复算。
4. 用文本包 + 媒体清单跑 `validateClassicPack(text, media)`：Zod、路径、许可、ID 引用、BGM 类型。
5. 文本包写入 `CQ_SEALED`（`courses/<id>/<version>/<upl>.json`），D1 batch 写 `courses` 行、`course_media` 行、审计；`WHERE version = ?` CAS。
6. 任一步失败都不切 D1；已上传 blob 保留，供重试命中。
7. 返回 `{ course: { id, slug, version } }`，与现有调用方兼容。

**兼容导入模式**：`POST /admin/courses` 仍接受只带 `{ pack }` 的自包含包（管理端原始上传、旧脚本、导入）。服务端检测 `media/`/`sounds/` 的 data URL，走同一 `splitClassicPack`：解码、算 sha、写 blob、生成清单、剥离文本，再按 B 继续。该模式请求体仍受 1.5 MB 限制；媒体更大的课程必须使用编辑器或先调用媒体上传接口。

**原子性**：blob 先写、D1 后切；失败只会留下孤儿 blob，不会出现“版本已切但媒体缺失”。D1 batch 失败整体不生效；已上传 blob 幂等可重试。

```mermaid
sequenceDiagram
  participant E as 编辑器
  participant W as Worker
  participant R as CQ_CONTENT
  participant S as CQ_SEALED
  participant D as D1
  E->>E: serializeClassic + splitClassicPack
  E->>W: HEAD/PUT /admin/course-media/:sha
  W->>R: 存在则跳过，否则写 blob/<sha>
  E->>W: POST /admin/courses { pack, media }
  W->>R: HEAD 核对每条 blob
  W->>W: validateClassicPack(text, media)
  W->>S: 写文本快照
  W->>D: batch(courses + course_media + audit, CAS)
  W-->>E: 201 { course }
```

### 10.3 存储布局与 D1

| 位置 | 内容 | 说明 |
|---|---|---|
| `CQ_SEALED` | `courses/<courseId>/<version>/<upl>.json` | 文本快照（含 sealed judges），不可被客户端读取 |
| `CQ_CONTENT` | `blob/<sha256>` | 媒体原始字节，内容寻址、跨课程去重 |
| D1 `courses` | 文本包 `bytes`/`sha256`、`courses.version` | 不再存媒体 |
| D1 `course_media` | `(course_id, version, path) → sha256,size,mime,media_id` | 发布批次写入；按当前版本读取 |

```sql
CREATE TABLE IF NOT EXISTS course_media (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  course_version INTEGER NOT NULL,
  path TEXT NOT NULL,
  media_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (course_id, course_version, path)
);

CREATE INDEX IF NOT EXISTS course_media_sha
  ON course_media(course_id, sha256);
```

- 不为 classic 引入 `course_versions`；仍以 `courses.version` 为单版本。`course_media` 按 `(course_id, version)` 读，版本切换天然隔离。
- 旧版 `course_media` 行保留一小段时间，供发布瞬间仍在线的页面按 `?v=旧版本` 取媒体；更早的行与无引用 blob 由 GC 清理。
- 不与 RPGJS 的 `media_assets`/`version_blobs` 混用：classic 的 `mediaId` 按课程局部语义，跨课程可能重名；两者只共享 `blob/<sha256>` 前缀。
- 删除课程时随 `courses` 级联删除 `course_media`；文本快照删除，blob 交由 GC（可能被其他课程引用）。

### 10.4 读回、重建与下发

- 服务端：`readStoredSourcePack(row)` 继续返回文本包（旧包仍可能含 data URL）；新增 `readStoredMedia(row)` 按 `(course_id, version)` 读清单。`loadClassicCourse` 用两者构造 `ValidatedClassicPack`。
- 学习端 DTO 不变：`classicLevelDetail.media` 仍是 `mediaId → paths`；BGM/头像/语音都按路径取文件。
- 文件路由：
  - 先查当前版本清单；命中则从 `blob/<sha256>` 读取，`Content-Type` 用清单 MIME，`ETag: "<sha256>"`。
  - 请求带 `?v=<当前版本>`：`Cache-Control: private, max-age=31536000, immutable`；不带版本：`private, no-cache`。
  - 支持 `If-None-Match` → 304；可选 `Range`（音频拖动）。
  - 清单未命中（旧包）：回退现有“整包 + data URL 解码”路径，保持旧课程可用。
  - 鉴权与路径隔离不变：`/files/*` 对 classic 的 levels/dialogues/challenges/judges 仍 403，sealed 永不下发。
- 浏览器 URL：`resolveClassicMediaCandidates` 在路径后追加 `?v=<courseVersion>`；课程版本变化后旧 URL 自然失效，不需要手工清缓存。
- 编辑器打开已发布课程：
  - `GET /api/v1/editor/courses/:id` 返回 `contentFiles`（文本，过滤 sealed）与 `media: [{ path, mediaId, sha256, size, mime, url }]`。
  - 编辑器逐个请求 `url`（课程归属校验 + sha 必须属于该课程清单），转 data URL 后合并进 `ClassicFullPack`；带进度、可取消。
  - 旧课程未拆分时，服务端仍把 data URL 放在 `contentFiles`，编辑器照旧直接打开。
- 导出/导入：编辑器导出仍是自包含 `ClassicFullPack`，导入格式不变；发布时才拆分。

### 10.5 发布校验与预算

`validateClassicPack(files, media?)` 扩展为接受媒体清单；不传时保持现有“整包含媒体”行为，兼容旧调用和测试。

1. 文本包路径白名单、Zod、ID 引用、对话图、判题、许可规则不变。
2. 媒体清单一并进入 `mediaPaths`、许可覆盖与 `mediaId` 解析；不再对 data URL 长度做 2 MiB 文本检查。
3. 媒体路径必须唯一；扩展名/MIME 在 `mp3/ogg/wav`（首版）内；`size` 与 R2 对象一致。
4. 预算：

| 项 | 硬限 | 警告 |
|---|---|---|
| 文本包 `JSON.stringify(text)` | 1.5 MB | 1 MiB |
| 单媒体 | 2 MiB | 512 KiB（BGM） |
| 课程媒体合计 | 16 MiB | 8 MiB |
| 媒体文件数 | 100 | 50 |
| 单首 BGM | 2 MiB | 512 KiB；推荐 ≤ 320 KiB |

5. BGM 专项：
   - `music.action = "play"` 的 `mediaId` 必须在清单中存在，且至少一个路径是音频；
   - 引用图片/字体报 `CLASSIC_MUSIC_MEDIA_TYPE`；
   - 缺许可仍报 `E_LICENSE_MISSING`；
   - 单曲 > 512 KiB 报 `CLASSIC_MUSIC_BUDGET_WARNING`；课程 BGM 合计 > 2 MiB 同一警告。
6. 新错误码：

```text
CLASSIC_MEDIA_SPLIT_REQUIRED   // 分离模式里仍带 media/sounds 或 data URL
MEDIA_NOT_UPLOADED             // 清单指向的 blob 不存在
MEDIA_SIZE_MISMATCH            // 清单 size 与 R2 对象不一致
MEDIA_HASH_MISMATCH            // 上传 body 与 sha 不符
MEDIA_TOTAL_TOO_LARGE          // 课程媒体合计超限
CLASSIC_MUSIC_MEDIA_INVALID    // mediaId 不存在
CLASSIC_MUSIC_MEDIA_TYPE       // 引用非音频
CLASSIC_MUSIC_BUDGET_WARNING   // 体积警告
```

### 10.6 格式版本、兼容与回滚

- `schemaVersion` 保持 1；`music` 仍是可选字段，旧课程包没有 BGM 合法。
- 旧发布包（媒体在包内）继续可读、可播放；不强制迁移；下次发布时自然拆分为文本 + blob。
- 新发布包只能被支持媒体清单的 Worker 读取。部署顺序：**先部署 Worker/学习端/编辑器，再发布新格式课程**；旧 Worker 读到文本包会因媒体缺失报 422，这是可接受的单向升级。
- 编辑器与 Worker 同源部署，旧编辑器打开新课程不在支持范围；若必须兼容，服务端可提供 `?format=json-data` 重建接口，首版不做。
- `CQ_CONTENT` 只在课程含媒体时必需；无媒体课程仍可只用 `CQ_SEALED`（或本地 D1 回退）。
- 回滚 = 用旧工程重新发布；按内容寻址的未变 blob 全部命中，发布很快。线上不保留可访问的旧版本 URL。
- BGM 不进入 sealed，不改变 `classic/course.json` 入口、判题与进度协议。

### 10.7 API/DTO

不新增学习端路由，不改 attempt/completion/progress。扩展只在 classic DTO 和发布侧：

```ts
// classicOutline
course: { /* ... */ music?: ClassicMusicCue }

// classicLevelDetail
level: { /* ... */ music?: ClassicMusicCue }
// dialogues.intro / dialogues.outro 已原样包含 dialogue.music
```

- `classicLevelDetail.media` 继续返回 `mediaId → paths`，BGM 不需要新字段。
- 学习端不接收媒体清单的 sha/size；只按路径请求。
- 发布侧新增：
  - `HEAD/PUT /api/v1/admin/course-media/:sha256`
  - `POST /api/v1/admin/courses` 接受 `{ pack, media }`；旧 `{ pack }` 作为兼容导入。
  - `GET /api/v1/editor/courses/:id` 的 classic 分支返回 `media` 描述符与 course-scoped 读取 URL。
- `classicOutline.course` 与 `classicLevelDetail.level` 只返回作者配置；最终曲目由学习端纯函数计算，预览与正式共用同一规则。

## 11. 示例课程与素材

### 11.1 示例编排

在 `courses/classic-demo` 中增加一个最小 BGM 示例：

| 层级 | 曲目 | 行为 |
|---|---|---|
| 课程默认 | `town_theme` | 进入课程页后，首次手势淡入 |
| `l02_sum` | `puzzle_theme` | 进入该关淡化切换；离开后回到课程默认 |
| `d01_intro` | `mentor_theme` | 对话期间播放；结束后回到课程/关卡底乐 |
| `l04_fizzbuzz` | `stop` | 本关保持安静，验证 `stop` 压制课程默认 |

音频素材必须：

- 有明确可再分发许可，并在 `licenses/*.json` 登记。
- 体积小、循环点干净；建议 20–60 秒、单声道、MP3 64–96 kbps。
- 不引用仓库内来源不明的 `music.mp3`；见设计书 §4.5 的素材审计结论。

### 11.2 素材格式建议

| 格式 | 浏览器覆盖 | 建议 |
|---|---|---|
| MP3 | 最广，Chromium/Edge/Safari 均可 | **首版推荐**；64–96 kbps 单声道 |
| OGG Vorbis | Chromium/Firefox；Safari/iOS 支持不稳定 | 可作桌面备选 |
| WAV | 全平台但体积大 | 仅短提示音，不适合 BGM |
| M4A/AAC | Safari 好，Chromium 较好 | 若启用必须补服务端 MIME |
| WebM/Opus | Chromium/Firefox；Safari 较新版本 | 首版不推荐 |

发布媒体清单会保存每条的 MIME，因此技术上台可以支持 `m4a`/`webm`；但浏览器矩阵与 `MEDIA_MIMES` 仍不一致。首版仍建议二选一：

- 只允许 mp3/ogg/wav，并在编辑器上传 accept、classic 校验器和媒体上传接口中明确拒绝 m4a/webm；
- 或补齐 `MEDIA_MIMES`、上传 MIME 映射与浏览器矩阵测试后再允许。

建议选前者，减少首版变量。服务端不再按扩展名猜 MIME，而是以清单登记值为准，并在上传/发布时校验它与扩展名一致。

## 12. 测试与验收

### 12.1 单元测试

- `classicMusicCueSchema`：接受 play/stop；拒绝未知字段、缺 mediaId、stop 带 mediaId、volume/fade 越界、外部 URL、`..` 路径。
- `resolveClassicMusic`：覆盖 5 种优先级组合，尤其“对话 stop 压制关卡 play”“关卡 stop 压制课程 play”“对话结束恢复底乐”。
- 音量/duck 计算：user=0、cue=0、voice=true、clamp 边界。
- 校验器：BGM 媒体不存在、引用图片、缺许可、体积警告；合法包通过。
- 编辑器模型：设置/清除/切换三种模式后 schema 往返；删除关卡/对话不残留 cue；重命名不影响 mediaId。
- 预览媒体 diff：只发新增/变化项；删除项被清理；重载发送全量。
- 草稿存储：schema 2→3 迁移、IDB 合并、媒体缺失、配额失败。
- 媒体拆分：`splitClassicPack` 把 `media/`、`sounds/` 从文本包剥离，data URL 解码字节与 sha 正确；`rehydrateClassicPack` 往返后与原始自包含包完全相等。
- 媒体去重：两个不同路径相同字节只产生一个 sha；上传接口重复 PUT 幂等。
- 发布校验：分离模式出现 data URL、缺失 blob、size 不符、媒体总量超限、BGM 引用图片、缺许可分别返回对应错误码；旧整包模式仍通过。
- 读回：`GET /editor/courses/:id` 的 classic 分支返回文本 + 媒体描述符；编辑器重建后 `classicDocumentFromFiles` 可打开；旧内嵌包仍可直接打开。
- 文件路由：清单命中时不再读取整包；`ETag`/304、`?v=` 长缓存与无版本 `no-cache` 行为正确；旧包回退路径不变。

### 12.2 前端/浏览器验收

| 编号 | 验收项 | 通过标准 |
|---|---|---|
| A18 | 格式与校验 | 合法 BGM 包通过；缺媒体、图片冒充音频、缺许可、stop 带媒体、超预算均给出路径与错误码 |
| A19 | 覆盖与切换 | 对话 > 关卡 > 课程正确；`stop` 压制上级；同曲目不重启；切关/结束对话恢复底乐 |
| A20 | 自动播放 | 加载后无声；首次 pointerdown/Enter/Space 后播放；`play()` 被拒绝时显示 blocked，不反复重试 |
| A21 | 用户控制 | 开关、音量、当前曲目/来源可用；刷新后偏好保留；关闭后不自动恢复；多语言/键盘/焦点正确 |
| A22 | 语音 ducking | 语音开始时 BGM 压低，结束/出错/跳过恢复；语音失败不影响 BGM 与对话 |
| A23 | 编辑器与预览 | 课程/关卡/对话三处可设置/继承/停止；试听显式点击；iframe 预览与正式播放器一致；编辑文本不重发音频 |
| A24 | 存储与预算 | 500 KiB 音频可保存/重开；超限有明确提示；文本包、媒体合计、单曲预算分别提示 |
| A25 | 隔离与回归 | BGM 不进入 D1 进度/attempt/completion；不请求第三方 URL；无 BGM 的老课程包行为不变；判题/解锁不受影响 |
| A26 | 移动与可访问性 | 窄屏音乐控件可操作；目录抽屉无焦点冲突；`aria-label`、可见焦点、状态非仅颜色；减少动画偏好不影响音乐开关 |
| A27 | 发布媒体分离 | 发布请求文本包不含 `media/`、`sounds/` 与 data URL；媒体按 sha 写入 R2；相同字节只上传一次；`course_media` 与版本一致 |
| A28 | 读回与缓存 | 打开已发布课程能重建音频 data URL 并试听/预览；`/files` 命中清单时的 `ETag`/`?v=` 缓存生效，不再读整包；旧内嵌包仍可播放 |

### 12.3 建议命令

实现工作包补充，至少包括：

```bash
npm test
npm run typecheck
npm run test:editor
npm run test:web
npm run test:classic-preview-toc
node scripts/validate-course.mjs courses/classic-demo
```

浏览器验收使用现有 Chromium/Edge 脚本，播放断言通过 `HTMLMediaElement` 状态与可控的测试音频完成；不依赖真实可听输出。

## 13. 风险与待定项

| 项目 | 本轮结论 | 风险/后续 |
|---|---|---|
| 文本包 1.5 MB / 媒体 16 MiB | 发布期分离后 BGM 不再挤占文本；建议 ≤ 320 KiB/首 | 媒体总量仍需限制；大音频拖慢首屏与移动流量 |
| 发布两阶段 | 媒体先传 blob，文本包后提交；失败留孤儿 blob | 需要 HEAD 跳过与 GC；断点重试要保证 sha 幂等 |
| 旧课程兼容 | 旧内嵌包继续走整包解码 | 旧包无法享受新缓存；下次发布自然迁移 |
| 客户端缓存 | `?v=` + sha ETag + immutable | 版本未更新时浏览器可能继续用旧音频；刷新/重新进入课程应拿到新版本 |
| localStorage 草稿 | 建议迁移媒体到 IndexedDB | 发布分离不解决本地配额；迁移涉及异步存储与旧草稿兼容 |
| 预览整包重发 | 建议协议 v2 做媒体增量 | 需学习端先部署；旧 iframe 兼容策略要测试 |
| 自动播放 | 首次手势后播放；blocked 可见 | 各浏览器策略不同；iframe 预览尤其明显 |
| 无缝循环 | HTMLAudio `loop` 可能有微小间隙 | 对氛围音乐可接受；高要求时再评估 Web Audio |
| 开始/切换延迟 | 单元素淡出再淡入，非重叠交叉 | 淡化期间有短暂低谷；不可接受时改双元素 |
| 音频格式 | 首版 mp3/ogg/wav；建议 mp3 | m4a/webm 当前 MIME 不完整；Safari/Opus 支持差异 |
| 响度不一 | 不做运行时归一化 | 作者需外部压缩/归一化；必要时增加“增益”字段 |
| 多标签页 | 不协调，可能同时播放 | 后续用 BroadcastChannel 选举唯一播放页 |
| 版权/许可 | 复用现有 license 校验 | 不检测相似度/盗版；作者自行负责 |
| 课程回滚 | 新包带 music，旧服务端 strict 拒绝 | 发布顺序：先部署新版本，再发布带音乐课程 |
| 无障碍 | 控件可键盘操作、状态有文本 | 音乐本身不可“看见”；不用 aria-live 朗读每次切曲 |
| 移动端省电/流量 | hidden 时暂停；会话内缓存 | 大型音频仍耗流量；后续可只预载当前曲 |

### 需要签批的选择

1. 是否接受“对话音乐临时、关卡/课程为底乐”的覆盖语义。
2. 是否接受“编辑器本地/导入/导出/预览保留 data URL，发布期媒体分离到 R2，读回时重建”的存储模型。
3. 是否把“草稿媒体迁移 IndexedDB”“预览媒体增量协议”“发布媒体分离与读回重建”纳入 BGM 同一里程碑。
4. 是否接受首版只支持 mp3/ogg/wav，示例使用 mp3。
5. 是否接受文本包 1.5 MB / 单媒体 2 MiB / 课程媒体合计 16 MiB / BGM 320 KiB 推荐、512 KiB 警告的预算。
6. 是否需要“课程级随机播放列表”或“章节音乐”；本提案不做。

## 14. 建议实现工作包

| 工作包 | 范围 | 依赖 | 完成标准 |
|---|---|---|---|
| W0 决策与冻结 | 确认覆盖语义、预算、格式、存储/预览前置项 | 无 | 本文状态从提案转为批准；拍板项写入设计书 |
| W1 格式与校验 | `classicMusicCueSchema`、course/level/dialogue 字段、DTO、共享校验 | W0 | A18；旧包兼容 |
| W1M 媒体分离与发布 | `splitClassicPack`/`rehydrateClassicPack`、媒体上传 API、`course_media`、发布校验、文件路由缓存、编辑器读回 | W0 | A27、A28；旧整包仍可读 |
| W2 播放核心 | `resolveClassicMusic`、`ClassicMusicController`、音量/淡变/autoplay/visibility、版本化媒体 URL | W1、W1M | A19、A20 |
| W3 播放器 UI 与 ducking | 音乐按钮/面板、偏好存储、i18n/键盘/响应式、语音回调 | W2 | A21、A22、A26 |
| W4 编辑器与预览 | `MusicCueField` 三处、试听、发布预检、预览媒体协议 v2 | W1M、W3 | A23、A27 |
| W5 草稿与预算 | IndexedDB 媒体存储迁移、文本/媒体/BGM 预算提示 | W4 | A24 |
| W6 示例与 E2E | `classic-demo` 曲目、许可、浏览器验收 | W2–W5 | A25；A18–A28 汇总 |

推荐串行：`W0 → W1 ∥ W1M → W2 → (W3 ∥ W4) → W5 → W6`。W1M 必须先于任何带媒体的发布；W4 的预览协议可先于 W5 完成；W5 若被否决，BGM 上限必须同步收紧。

## 15. 关键拍板

1. BGM 是课程播放器页面级音频，不是对话组件私有能力；全页单控制器。
2. 配置层级固定为课程默认、关卡覆盖、对话覆盖；优先级对话 > 关卡 > 课程。
3. 缺省表示继承，`stop` 表示显式压制；对话 `stop` 只在对话期间生效。
4. 同曲目不重启；曲目变化才淡出换源淡入；首版不做重叠交叉淡化。
5. 页面加载不自动出声；首次 pointerdown/Enter/Space 解锁；失败显示 blocked。
6. 用户控制包含开关、音量和当前曲目；偏好只存本机，不进入进度。
7. 语音播放时 BGM 自动 duck 到 35%，语音结束恢复。
8. BGM 只允许课程包内 `sounds/` 音频；发布时按 sha 分离到 R2，沿用 media-id、许可、鉴权；不热链、不服务端转码。
9. 本地草稿/导入导出/预览使用自包含 data URL；发布包只含文本，媒体走 `blob/<sha256>`；读回/导出时重建。文本包 ≤ 1.5 MB，单媒体 ≤ 2 MiB，课程媒体 ≤ 16 MiB。
10. 草稿媒体 IndexedDB、预览媒体增量、发布媒体分离与读回重建是 BGM 的前置工程；未批准则 BGM 降级为限容实验。
11. BGM 推荐每首 ≤ 320 KiB、超过 512 KiB 警告；格式首选 MP3。

---

# 附录 A：学习端伪代码

```ts
// pure resolver，编辑器预览与正式播放器共用
export function resolveClassicMusicCue(input: {
  course?: ClassicMusicCue;
  level?: ClassicMusicCue;
  dialogue?: ClassicMusicCue;
  userEnabled: boolean;
}): ClassicMusicCue | null {
  if (!input.userEnabled) return null;
  const cue = [input.dialogue, input.level, input.course].find((item) => item !== undefined);
  return cue?.action === "play" ? cue : null;
}

// ClassicCoursePage
const [voicePlaying, setVoicePlaying] = useState(false);
const music = useClassicMusic({
  courseId: course.id,
  courseVersion: outline?.course.version ?? "",
  courseMusic: outline?.course.music,
  levelMusic: detail?.level.music,
  dialogueMusic: activeDialogue?.music, // intro / outro / preview override
  media: detail?.media,
  mediaUrls: preview?.mediaUrls,
  voicePlaying,
});

<MusicControl state={music.state} enabled={music.enabled} volume={music.volume}
  onToggle={music.setEnabled} onVolume={music.setVolume} onUnlock={music.unlock} />
```

# 附录 B：编辑器 `MusicCueField` 状态

```ts
type MusicCueMode = "inherit" | "play" | "stop";

interface MusicCueFieldProps {
  value?: ClassicMusicCue;
  /** 课程默认没有“继承”。 */
  allowInherit: boolean;
  audioMediaIds: string[];
  onChange(value: ClassicMusicCue | undefined): void;
  onUploadRequest?(): void;
  onPreview(mediaId: string): void;
  onStopPreview(): void;
}
```

- `inherit` → `onChange(undefined)`
- `stop` → `onChange({ action: "stop", fadeMs: value?.fadeMs })`
- `play` → 保留已有 `mediaId/title/volume/fadeMs`；若没有音频则先要求上传
- 试听不受发布状态影响；只播放草稿包内 data URL。
