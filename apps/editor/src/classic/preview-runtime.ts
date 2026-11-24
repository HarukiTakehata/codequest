import type { Lang, RunRequest, RunResponse } from "@codequest/judge";

export interface ClassicPreviewRunner {
  run: (stdin: string) => Promise<RunResponse>;
  close: () => void;
}

/** Editor preview only: student code is always delegated to Worker/WASM/container runtimes. */
export async function createClassicPreviewRunner(
  lang: Lang,
  code: string,
  files: Record<string, string> = {},
  timeoutMs = 10_000,
): Promise<ClassicPreviewRunner> {
  if (lang === "shell") {
    const { openAutomatedContainerSession } = await import("@codequest/runtime-shell/src/container-runtime");
    const session = await openAutomatedContainerSession(files, { requestId: "classic-editor-preview" });
    return {
      run: (stdin) => session.run({ lang, code, stdin, files, timeoutMs }),
      close: () => session.close(),
    };
  }

  const run = async (stdin: string): Promise<RunResponse> => {
    const request: RunRequest = { lang, code, stdin, files, timeoutMs };
    switch (lang) {
      case "javascript":
        return (await import("@codequest/runtime-js/src/client")).runJs(request);
      case "python":
        return (await import("@codequest/runtime-pyodide/src/client")).runPython(request);
      case "cpp":
        return request.files?.__template_wasm_base64
          ? (await import("@codequest/runtime-clang/src/client")).runCpp(request)
          : (await import("@codequest/runtime-clang/src/online-client")).runCppOnline(request);
      case "java":
        return (await import("@codequest/runtime-java/src/client")).runJava(request);
      default:
        throw new Error("不支持的预览语言");
    }
  };

  return { run, close: () => undefined };
}
