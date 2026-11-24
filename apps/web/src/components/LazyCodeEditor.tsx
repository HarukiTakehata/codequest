import { lazy, Suspense } from "react";
import type { CodeEditorProps } from "./CodeEditor";

/**
 * Monaco 体积较大（约 1 MB gzip 的核心编辑器），只在真正进入挑战/代码区时加载。
 * `import type` 会被编译期擦除，因此这里不会把 CodeEditor 及其 Monaco 依赖带进首屏。
 */
const CodeEditor = lazy(() =>
  import("./CodeEditor").then((module) => ({ default: module.CodeEditor }))
);

export function LazyCodeEditor(props: CodeEditorProps) {
  return (
    <Suspense fallback={<div className="code-editor code-editor-loading" aria-hidden="true" />}>
      <CodeEditor {...props} />
    </Suspense>
  );
}
