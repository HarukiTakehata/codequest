export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_STORAGE_KEY = "codequest-theme";

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

export function resolveTheme(saved: unknown, systemPrefersDark: boolean): Theme {
  return isTheme(saved) ? saved : systemPrefersDark ? "dark" : "light";
}

export function readSavedTheme(): unknown {
  try { return window.localStorage.getItem(THEME_STORAGE_KEY); } catch { return null; }
}

export function saveTheme(theme: Theme): void {
  try { window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* storage may be disabled */ }
}

interface ThemeRoot {
  dataset: Record<string, string | undefined>;
  style: { colorScheme: string };
}

export function applyTheme(theme: Theme, root: ThemeRoot = document.documentElement): void {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}
