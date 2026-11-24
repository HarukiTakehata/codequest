/**
 * Monaco 语言 id 与文件扩展名的纯映射。
 *
 * 单独成模块，供不加载 Monaco 的界面（例如自由模式工具栏）静态引用；
 * `editor.ts` 再导出同一份映射，避免把整个 Monaco 主包带进首屏 chunk。
 */
export const LANG_IDS: Record<string, string> = {
  javascript: "javascript", python: "python", cpp: "cpp", shell: "shell", java: "java",
};
