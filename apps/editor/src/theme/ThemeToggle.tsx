import { Moon, Sun } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";
import { useTheme } from "./ThemeProvider";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const { tx } = useEditorI18n();
  const dark = theme === "dark";
  const label = tx(dark ? "cx.theme.light" : "cx.theme.dark");
  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      aria-pressed={dark}
      data-testid="theme-toggle"
    >
      {dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
    </button>
  );
}
