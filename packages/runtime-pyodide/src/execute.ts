import type { RunRequest, RunResponse } from "@codequest/judge";

/** Pyodide 运行时工件已 vendored 到 apps/web/public/pyodide（无 CDN 依赖）。 */
export const PYODIDE_BASE = "/pyodide/";

/** 在用户代码之前注入：patch stdin/stdout/stderr，提供 input()（设计 §5.2）。 */
export const PYTHON_BOOTSTRAP = `
import sys, io, builtins
_cq_lines = __cq_stdin.splitlines()
_cq_idx = 0
def _cq_input(prompt=''):
    global _cq_idx
    sys.stdout.write(str(prompt))
    if _cq_idx >= len(_cq_lines):
        raise EOFError('EOF when reading a line')
    line = _cq_lines[_cq_idx]
    _cq_idx += 1
    return line
builtins.input = _cq_input
class _CqStream(io.TextIOBase):
    def __init__(self):
        self._buf = []
    def write(self, text):
        self._buf.append(str(text))
        if sum(len(part) for part in self._buf) > 1024 * 1024:
            raise RuntimeError('stdout 超过 1MB 输出上限')
        return len(text)
    def flush(self):
        pass
    def getvalue(self):
        return ''.join(self._buf)
_cq_out = _CqStream()
_cq_err = _CqStream()
sys.stdout = _cq_out
sys.stderr = _cq_err
`.trim();

export interface PyodideNamespace {
  set(key: string, value: unknown): void;
  destroy?(): void;
}

export interface PyodideLike {
  globals: PyodideNamespace;
  runPythonAsync(code: string, options?: { globals?: PyodideNamespace }): Promise<unknown>;
  runPython(code: string, options?: { globals?: PyodideNamespace }): unknown;
}

/** 运行时内核，接受任意 Pyodide 实例（浏览器 Worker 与 Node 测试共用同一份逻辑）。 */
export async function executePython(
  pyodide: PyodideLike,
  request: RunRequest,
): Promise<RunResponse> {
  // 每次运行使用独立命名空间，使常驻 Pyodide 不会把上一次运行的变量泄漏到下一次。
  const namespace = pyodide.runPython("{}") as PyodideNamespace;
  let thrown = "";
  let stdout = "";
  let stderr = "";
  try {
    namespace.set("__cq_stdin", request.stdin);
    await pyodide.runPythonAsync(PYTHON_BOOTSTRAP, { globals: namespace });
    try {
      await pyodide.runPythonAsync(request.code, { globals: namespace });
    } catch (error) {
      thrown = `${error instanceof Error ? error.message : String(error)}\n`;
    }
    try {
      stdout = String(pyodide.runPython("sys.stdout.getvalue()", { globals: namespace }) ?? "");
      stderr = String(pyodide.runPython("sys.stderr.getvalue()", { globals: namespace }) ?? "");
    } catch {
      stderr += "无法读取 Python 输出缓冲区\n";
    }
  } finally {
    namespace.destroy?.();
  }
  stderr += thrown;
  return { stdout, stderr, exitCode: stderr.trim() ? 1 : 0, logs: [] };
}
