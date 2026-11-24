import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
// editor.all 只注册编辑器交互特性（查找/建议/折叠/括号匹配/注释等），不含语言服务；
// 保持 classic 编辑器原有操作手感，同时避免 JSON/CSS/HTML/TS 服务。
import "monaco-editor/esm/vs/editor/editor.all.js";
// 只注册 classic 需要的五种语言：basic-languages 是 Monarch 语法高亮，不需要语言服务 worker。
// 不要改回 `import * as monaco from "monaco-editor"`：那会连带打包 JSON/CSS/HTML/TS 语言服务。
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution";
import "monaco-editor/esm/vs/basic-languages/java/java.contribution";
import "monaco-editor/esm/vs/basic-languages/shell/shell.contribution";
import EditorWorker from "./monaco-editor.worker?worker";
import { shellCompletions } from "./shell-completion";

// Vite 必须显式接线 Monaco worker；用户代码始终在独立 Worker 内运行。
(self as unknown as { MonacoEnvironment: { getWorker(): Worker } }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// Shell 补全 provider：applet 清单来自构建期固化的教学镜像工具集。
let shellApplets: string[] = [];
if (typeof fetch !== "undefined") {
  void fetch(new URL("/shell-applets.txt", location.href))
    .then((response) => response.ok ? response.text() : "")
    .then((text) => { shellApplets = text.split("\n").map((s) => s.trim()).filter(Boolean); })
    .catch(() => undefined);
}
let shellCompletionDetail = "";
export function setShellCompletionDetail(detail: string): void {
  shellCompletionDetail = detail;
}

monaco.languages.registerCompletionItemProvider("shell", {
  triggerCharacters: [" "],
  provideCompletionItems(model, position) {
    const word = model.getWordUntilPosition(position);
    const range: monaco.IRange = {
      startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
      startColumn: word.startColumn, endColumn: word.endColumn,
    };
    return {
      suggestions: shellCompletions(shellApplets, word.word).map((name) => ({
        label: name,
        kind: monaco.languages.CompletionItemKind.Function,
        insertText: name,
        detail: shellCompletionDetail,
        range,
      })),
    };
  },
});

export { monaco };

export type Marker = { line: number; message: string };

export { LANG_IDS } from "./editor-languages";

export function setDiagnostics(editor: monaco.editor.IStandaloneCodeEditor, markers: Marker[]): void {
  const model = editor.getModel();
  if (!model) return;
  monaco.editor.setModelMarkers(model, "codequest", markers.map((m) => ({
    severity: monaco.MarkerSeverity.Error,
    startLineNumber: m.line,
    startColumn: 1,
    endLineNumber: m.line,
    endColumn: model.getLineMaxColumn(m.line),
    message: m.message,
  })));
}
