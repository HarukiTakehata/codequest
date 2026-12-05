import { useEffect, useRef } from "react";
import { LANG_IDS, monaco, setDiagnostics, setShellCompletionDetail } from "../editor";
import type { Lang } from "../types";
import { useI18n } from "../i18n/I18nProvider";
import { useTheme } from "../theme/ThemeProvider";

export interface CodeEditorProps {
  value: string;
  language: Lang;
  onChange: (value: string) => void;
  diagnostics?: { line: number; message: string }[];
  readOnly?: boolean;
  /** Monaco 实例创建完成、可以接受输入时通知调用方。 */
  onReady?: () => void;
}

export function CodeEditor({ value, language, onChange, diagnostics = [], readOnly = false, onReady }: CodeEditorProps) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    if (!container.current) return;
    const instance = monaco.editor.create(container.current, {
      value,
      language: LANG_IDS[language],
      theme: theme === "dark" ? "vs-dark" : "vs",
      automaticLayout: true,
      fontSize: 13,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      lineNumbersMinChars: 3,
      padding: { top: 10 },
      readOnly,
      domReadOnly: readOnly,
    });
    instance.onDidChangeModelContent(() => changeRef.current(instance.getValue()));
    editor.current = instance;
    readyRef.current?.();
    return () => { instance.dispose(); editor.current = null; };
    // 仅在挂载时创建；语言/值变化通过下方 effect 同步。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    monaco.editor.setTheme(theme === "dark" ? "vs-dark" : "vs");
  }, [theme]);

  useEffect(() => {
    setShellCompletionDetail(t("completion.teachingApplet"));
  }, [t]);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, LANG_IDS[language]);
  }, [language]);

  useEffect(() => {
    if (editor.current && editor.current.getValue() !== value) editor.current.setValue(value);
  }, [value]);

  useEffect(() => {
    editor.current?.updateOptions({ readOnly, domReadOnly: readOnly });
  }, [readOnly]);

  useEffect(() => {
    if (editor.current) setDiagnostics(editor.current, diagnostics);
  }, [diagnostics]);

  return <div className="code-editor" ref={container} aria-label={t("editor.label")} />;
}
