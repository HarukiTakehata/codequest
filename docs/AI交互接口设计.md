# AI 交互接口调研（提案，未实现）

> 调研日期：2026-12-04  
> 目标：为 AI 助手接入经典课程学习端 / 编辑器做准备。  
> 本文只记录现状与可行方案，不包含实现；当前代码未修改。

## 结论摘要

| 问题 | 结论 |
|---|---|
| 1. 能否做单次、细化到代码具体内容的 driver.js 事件？ | **driver.js 原生不能**。它只能高亮 DOM 元素，不理解代码行/列/选区。可通过“Monaco 代码装饰 + 临时 DOM 覆盖层”适配出一次代码范围引导，但不是 driver.js 原生能力。 |
| 2. 如果不能，能否发起一次编辑器内容高亮？ | **可以**。Monaco 支持 `createDecorationsCollection`、`revealRangeInCenterIfOutsideViewport`、`setSelection`。但当前 `CodeEditor` 没有对外暴露高亮 API，需要新增。 |
| 3. 编辑器是否有内容读写接口？ | **代码编辑器没有公开接口**。`CodeEditor` 是受控组件，内容保存在父组件 `code` state，Monaco 实例是内部 ref；没有 ref/全局/postMessage 读写 API。课程编辑器有进程内的 `ClassicDocument` 纯函数模型，但同样没有外部接口。 |

---

## 1. driver.js 能否细化到代码具体内容

### 现状

- 依赖版本：`driver.js@1.14.0`（`apps/web/package.json`）。
- `DriveStep.element` 的类型是 `string | Element | (() => Element)`（`node_modules/driver.js/dist/driver.js.d.ts:143`）。
- 当前 classic 引导只按 `data-tour` 选择器定位页面区域：
  - `apps/web/src/tour/index.ts` 的 `GUIDE_SELECTORS`
  - `packages/classic-dialogue-ui` 的对话引导入口
- driver.js 的职责是：
  1. 解析元素；
  2. 用 `getBoundingClientRect()` 计算高亮矩形；
  3. 绘制遮罩与 popover。

它**没有**代码模型、行号、列号、选区或文本范围的概念。

### 直接做法的问题

不能直接用 `code` 字符串定位 DOM：

- Monaco 的代码行是虚拟化渲染的 `.view-line`，只有视口附近存在 DOM；
- 行号对应关系、自动换行、横向滚动、折叠、字体缩放都会改变 DOM；
- 代码内容变化后，旧的 `.view-line` 节点可能被复用或移除；
- 直接选择 `.view-line:nth-child(...)` 不具备语义稳定性，跨语言/跨主题/跨布局都不可靠。

因此：

> **driver.js 本身不能完成“高亮第 3 行第 5–12 列的函数名”这种代码级事件。**

### 可行的适配方式

推荐把 driver.js 当作“最终展示层”，把 Monaco 当作“代码语义层”：

1. AI 传入代码范围（1-based 行列）；
2. 调用 Monaco API 将范围滚动到可见区域；
3. 用 Monaco decoration 标出代码范围；
4. 计算该范围在页面上的矩形；
5. 创建一个临时 DOM 覆盖层（`position: fixed`、`pointer-events: none`），覆盖在代码范围上；
6. 把覆盖层作为 `element` 传给 driver.js 的单步 `highlight()` / `createTour()`；
7. 在关闭、滚动、缩放、代码变化时清理覆盖层和 decoration。

这种方案可以做到“一次 AI 请求 → 一次代码范围高亮 + popover”，但需要新增适配层，不能只靠现有 `GUIDE_SELECTORS`。

### 需要特别注意

- Monaco 的 `getScrolledVisiblePosition()` 对超出视口的位置不准确，必须先 `revealRange`；
- 覆盖层挂在 `document.body` 下更容易避免 Monaco 内部 `overflow: hidden` 裁切；
- 页面滚动、窗口 resize、Monaco 滚动都必须重新计算；
- driver.js 在同一实例上只能有一个活动步骤，已有剧情引导与 AI 高亮需要互斥或排队；
- c2w 模式下编辑器是 xterm，不是 Monaco，不存在代码行/列语义，只能退化为整块终端高亮或不支持。

---

## 2. 编辑器内容高亮是否可行

### 可行，且应优先使用 Monaco 原生 decoration

Monaco 0.52.2 提供：

- `editor.createDecorationsCollection(decorations)`（`editor.api.d.ts:2814`）
- `editor.deltaDecorations`（兼容旧 API，已标记 deprecated）
- `editor.revealRangeInCenterIfOutsideViewport(range, scrollType)`（`editor.api.d.ts:2778`）
- `editor.setSelection(range)`
- `model.getVersionId()`、`onDidChangeModelContent`

推荐高亮形态：

```ts
{
  range: {
    startLineNumber: 3, startColumn: 5,
    endLineNumber: 3, endColumn: 13,
  },
  options: {
    className: "cq-ai-code-highlight",
    isWholeLine: false,
    overviewRuler: { color: "...", position: 4 },
    minimap: { color: "...", position: 1 },
  },
}
```

对于整行提示，可用 `isWholeLine: true`。样式通过主题感知 CSS 类实现，不要在每个 decoration 上写死颜色。

### 当前缺口

`apps/web/src/components/CodeEditor.tsx`：

- `editor` 是组件内部 `useRef`；
- 组件只接受 `value / language / onChange / diagnostics / readOnly`；
- 没有 `forwardRef`，也没有 `useImperativeHandle`；
- `apps/web/src/components/LazyCodeEditor.tsx` 只透传 props，不转 ref。

所以目前**无法从 AI 或页面外层发起一次编辑器高亮**；需要新增一个显式的高亮 API（见第 3 节）。

### 建议的高亮 API 语义

- `highlightRange(range, { kind: "hint" | "error" | "focus", label? })`
- `clearHighlight(id?)`
- `revealRange(range)`
- `getSelection()` / `setSelection(range)`

高亮应支持：

- 单行/多行；
- 是否整行；
- 主题切换；
- 只读编辑器（移动端只读降级仍可高亮）；
- 代码内容变化后自动失效或重新定位；
- 与 `setDiagnostics` 的红色错误标记区分视觉层级。

---

## 3. 编辑器内容读写接口现状

### 3.1 学习端代码编辑器

当前数据流：

```text
ClassicCoursePage / FreeMode
  code state
    ↓ value
  LazyCodeEditor
    ↓ props
  CodeEditor
    ↓ create
  Monaco instance（内部 ref）
    ↓ onDidChangeModelContent
  onChange(value)
    ↓
  父组件 setCode
```

相关位置：

- `apps/web/src/components/CodeEditor.tsx`
  - `value` / `onChange` / `readOnly` props；
  - 内部 `editor` ref；
  - 外部 `value` 变化时 `editor.setValue(value)`；
  - 没有 ref 透传或命令式方法。
- `apps/web/src/components/LazyCodeEditor.tsx`
  - 只做懒加载，不转发 ref。
- `apps/web/src/components/ClassicCoursePage.tsx`
  - `code` state、`visibleCode`、`LazyCodeEditor`、运行/提交时读取 `code`。
- `apps/web/src/components/FreeMode.tsx`
  - 独立 `code` state，同样只在 React 内部使用。
- `apps/web/src/editor.ts`
  - 导出 Monaco；`setDiagnostics()` 直接使用 model markers，说明“编辑器内部操作”是可行的，但目前只服务于诊断。

结论：

- **读**：Monaco 内部有 `getValue()`，父组件 state 也有当前值；但外部 AI 拿不到。
- **写**：Monaco 有 `setValue()` / `executeEdits()`；父组件通过 `setCode` 控制；但外部 AI 没有入口。
- **没有**：`window.CodeEditor`、全局事件、postMessage 代码内容协议、HTTP 实时内容接口。

> 注意：直接用 `setValue` 会重置撤销栈和光标位置。AI 的局部修改应优先使用 `executeEdits("ai", edits)`，并同时同步父组件 state；否则受控组件的 `value` effect 可能再次 `setValue`，造成撤销栈丢失或循环更新。

### 3.2 经典课程编辑器（课程内容，不是学生代码）

课程编辑器有完整的内存模型：

- `apps/editor/src/classic/model.ts`
  - `ClassicDocument { course, levels, dialogues, files }`
  - `updateCourse`、`updateLevel`、`updateDialogue`、`patchNode`、`addNode`、`removeNode` 等纯函数；
- `apps/editor/src/App.tsx`
  - 持有 `doc` / `ui`，通过 `onDoc` / `onUi` 更新；
- `apps/editor/src/classic/serialize.ts`
  - `serializeClassic(doc)` 生成完整 classic pack；
- `apps/editor/src/components/classic/ClassicPreview.tsx`
  - 通过 `CLASSIC_PREVIEW_DOCUMENT` 把完整 pack 发给 iframe；
- `src/lib/classic/preview-protocol.ts`
  - 现有消息只包含 `files / levelId / dialogueId / nodeId / dialogueRun`；
- `apps/web/src/components/ClassicPreviewHost.tsx`
  - 学习端只回传 `ready` / `navigate`，**不回传代码内容**。

结论：

- 课程编辑器有进程内的读写模型，AI 如果与编辑器同处一个页面，可以直接调用纯函数或 `onDoc`；
- 但对外没有 API；跨窗口/跨进程 AI 无法直接读写；
- 预览 iframe 内部的代码 state 也不在父编辑器可见范围内。

---

## 4. 建议的 AI 接口形态

### 4.1 代码编辑器命令式句柄

建议给 `CodeEditor` / `LazyCodeEditor` 增加 ref 转发，定义类似：

```ts
export interface CodeRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface CodeEditorHandle {
  getValue(): string;
  getLanguage(): string;
  getSelection(): CodeRange | null;
  setValue(value: string): void;
  applyEdit(edit: { range: CodeRange; text: string }): boolean;
  revealRange(range: CodeRange): void;
  highlightRange(range: CodeRange, options?: {
    kind?: "hint" | "error" | "focus";
    wholeLine?: boolean;
    label?: string;
  }): string;
  clearHighlight(id?: string): void;
  focus(): void;
  getVersionId(): number;
}
```

要求：

- `applyEdit` 优先走 `executeEdits`，保留撤销；
- 所有写入都要同步 `onChange`，保证父组件 state 与 Monaco model 一致；
- 返回 `versionId`，用于 AI 请求的乐观并发校验；
- `highlightRange` 返回可清理的 id；
- `LazyCodeEditor` 使用 `forwardRef`；Suspense 加载完成前调用要排队或返回明确错误。

### 4.2 页面级 AI 桥

建议新增独立的版本化协议，而不是把代码内容塞进现有预览协议：

```ts
// 建议的请求/响应形状（未实现）
type AiCodeRequest =
  | { id: string; type: "code.read"; }
  | { id: string; type: "code.write"; baseVersion: number; range?: CodeRange; text: string; }
  | { id: string; type: "code.highlight"; range: CodeRange; label?: string; }
  | { id: string; type: "guide.highlight"; target: GuideTarget; title?: string; description?: string; }
  | { id: string; type: "guide.highlightCode"; range: CodeRange; title?: string; description?: string; };
```

约束建议：

- same-origin / 明确的 origin allowlist；
- 每个请求带 `requestId`、实例标识、页面路由、关卡 id、语言；
- 写入带 `baseVersion`，版本不匹配返回冲突而不是覆盖；
- 写入用户可见、可撤销；不要静默提交判题；
- AI 仍不得在主线程或服务端执行学生代码，执行只走现有 Worker/WASM/c2w；
- 对 iframe 预览，桥必须运行在 iframe 内或由父窗口转发；不能只改父窗口 state。

### 4.3 driver.js 代码级引导接口

不建议扩展 `guide.target` 枚举去表达代码范围；代码引导应使用独立参数：

```ts
{
  type: "guide.highlightCode",
  range: { startLineNumber, startColumn, endLineNumber, endColumn },
  title?: string,
  description?: string,
}
```

内部实现：

1. Monaco `revealRangeInCenterIfOutsideViewport`；
2. Monaco decoration 高亮；
3. 计算范围 client rect；
4. 创建临时 fixed overlay；
5. `driver.highlight({ element: overlay, popover: {...} })` 或单步 tour；
6. 关闭/滚动/resize/内容变化时清理。

这是一次“AI 请求驱动的单步 driver 事件”，但不是 driver.js 自带的代码感知能力。

---

## 5. 现状证据索引

| 位置 | 现状 |
|---|---|
| `apps/web/src/components/CodeEditor.tsx` | 受控 Monaco 组件；内部 ref；无 ref 转发、无高亮/读写 API |
| `apps/web/src/components/LazyCodeEditor.tsx` | 仅懒加载，不转发 ref |
| `apps/web/src/editor.ts` | 导出 Monaco；`setDiagnostics()` 使用 model markers |
| `apps/web/src/components/ClassicCoursePage.tsx` | `code` state + `LazyCodeEditor`；运行/提交读取 state |
| `apps/web/src/components/FreeMode.tsx` | 独立 `code` state + `LazyCodeEditor` |
| `apps/web/src/tour/index.ts` | driver.js 目标为 `data-tour` DOM 选择器；无代码范围 |
| `packages/classic-dialogue-ui` | 剧情引导按 `node.guide` 触发 driver.js |
| `src/lib/classic/preview-protocol.ts` | 现有预览协议只传 pack / 关卡 / 对话 / 节点 |
| `apps/editor/src/classic/model.ts` | 课程编辑器的纯函数文档模型 |
| `apps/editor/src/components/classic/ClassicPreview.tsx` | 向 iframe 发送完整 pack；不回传代码 |
| `apps/web/src/components/ClassicPreviewHost.tsx` | 只回传 `ready` / `navigate` |

---

## 6. 验收建议（实现时）

### 单元测试

- 代码范围校验：1-based、越界、空范围、反向范围；
- `applyEdit` 与 `getValue` / `versionId` 的一致性；
- 版本冲突拒绝覆盖；
- decoration 创建/清理幂等；
- 主题切换后高亮样式仍可读。

### 浏览器验收

1. 打开 classic 关卡，AI 请求读取代码 → 返回 Monaco 当前内容；
2. AI 请求高亮第 N 行 → 对应范围出现 decoration，并滚动到视口内；
3. 用户在编辑器内输入 → 高亮位置随 model 更新或自动清理；
4. AI 写入局部范围 → 内容更新、`onChange` 同步、撤销栈保留；
5. 关闭/切换关卡/切换语言 → 高亮清理；
6. 预览 iframe 内的 AI 桥 origin 校验失败时不响应；
7. c2w 终端模式请求代码高亮 → 明确返回“不支持代码范围”或退化为终端区域提示。

### 安全边界

- AI 只能编辑/高亮，不得绕过 Worker/WASM 执行边界；
- 不允许 AI 自动提交判题；
- 不允许通过 AI 接口读取隐藏测试用例或 sealed 内容；
- 跨窗口消息必须做 origin + schema 校验；
- 写入应可撤销，并在界面提示当前内容已由 AI 修改。

---

## 7. 仍待确认

1. AI 助手运行位置：同页面 React 内、编辑器父窗口，还是独立远程服务？
2. 写入是否需要用户确认？还是允许直接修改并提供撤销？
3. 高亮是否需要同时支持多段代码范围？
4. 是否需要 AI 读取运行结果、诊断、测试用例状态，而不仅是代码文本？
5. c2w/终端模式是否纳入首期 AI 能力，还是只支持 Monaco 代码编辑器？
