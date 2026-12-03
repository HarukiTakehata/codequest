import type { Lang, RunRequest, RunResponse } from "@codequest/judge";

export interface ExtendedRun extends RunResponse {
  files?: Record<string, string>;
}

type PythonClient = typeof import("@codequest/runtime-pyodide/src/client");
type CppOnlineClient = typeof import("@codequest/runtime-clang/src/online-client");
type CppTemplateClient = typeof import("@codequest/runtime-clang/src/client");
type JavaClient = typeof import("@codequest/runtime-java/src/client");
type JsClient = typeof import("@codequest/runtime-js/src/client");

let pythonModule: Promise<PythonClient> | null = null;
let cppOnlineModule: Promise<CppOnlineClient> | null = null;
let cppTemplateModule: Promise<CppTemplateClient> | null = null;
let javaModule: Promise<JavaClient> | null = null;
let jsModule: Promise<JsClient> | null = null;

function loadPython(): Promise<PythonClient> {
  pythonModule ??= import("@codequest/runtime-pyodide/src/client");
  return pythonModule;
}
function loadCppOnline(): Promise<CppOnlineClient> {
  cppOnlineModule ??= import("@codequest/runtime-clang/src/online-client");
  return cppOnlineModule;
}
function loadCppTemplate(): Promise<CppTemplateClient> {
  cppTemplateModule ??= import("@codequest/runtime-clang/src/client");
  return cppTemplateModule;
}
function loadJava(): Promise<JavaClient> {
  javaModule ??= import("@codequest/runtime-java/src/client");
  return javaModule;
}
function loadJs(): Promise<JsClient> {
  jsModule ??= import("@codequest/runtime-js/src/client");
  return jsModule;
}

/** 主线程仅按语言懒加载对应 Worker，绝不在此执行用户代码（AGENTS.md #4）。 */
export async function runCode(lang: Lang, request: RunRequest): Promise<ExtendedRun> {
  switch (lang) {
    case "javascript":
      return (await loadJs()).runJs(request);
    case "python":
      return (await loadPython()).runPython(request);
    case "shell":
      throw new Error("Shell 必须通过常驻容器会话运行，不能创建一次性模拟运行时");
    case "cpp":
      // M3：浏览器内 wasm-clang 真编译；challenge 显式声明 template 时才走模板模式。
      return request.files?.__template_wasm_base64
        ? (await loadCppTemplate()).runCpp(request)
        : (await loadCppOnline()).runCppOnline(request);
    case "java":
      return (await loadJava()).runJava(request);
  }
}

/** 进入语言页签后预热可复用运行时；Shell 由容器会话负责，JS 无大运行时。 */
export async function warmRuntime(lang: Lang): Promise<void> {
  switch (lang) {
    case "python":
      await (await loadPython()).warmPython();
      return;
    case "cpp":
      await (await loadCppOnline()).warmCpp();
      return;
    case "java":
      await (await loadJava()).warmJava();
      return;
    default:
      return;
  }
}

/** 切换语言或离开自由模式时释放常驻 Worker / 运行时实例。 */
export function disposeRuntime(lang: Lang): void {
  switch (lang) {
    case "python": {
      const loaded = pythonModule;
      pythonModule = null;
      if (loaded) void loaded.then((module) => module.disposePython()).catch(() => undefined);
      return;
    }
    case "cpp": {
      const online = cppOnlineModule;
      cppOnlineModule = null;
      cppTemplateModule = null;
      if (online) void online.then((module) => module.disposeCpp()).catch(() => undefined);
      return;
    }
    case "java": {
      const loaded = javaModule;
      javaModule = null;
      if (loaded) void loaded.then((module) => module.disposeJavaRuntime()).catch(() => undefined);
      return;
    }
    default:
      return;
  }
}
