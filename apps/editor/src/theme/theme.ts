/** Editor-local theme contract; mirrors the domain convention without importing other apps. */
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_STORAGE_KEY = "codequest-theme";
export const THEME_DARK_COLOR = "#101626";
export const THEME_LIGHT_COLOR = "#f3f5f8";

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

export function themeColor(theme: Theme): string {
  return theme === "dark" ? THEME_DARK_COLOR : THEME_LIGHT_COLOR;
}

export interface CanvasPalette {
  grid: string;
  blockedFill: string;
  blockedLine: string;
  emptyTile: string;
}

/** Canvas pixels are drawn imperatively, so they need their own theme-aware colours. */
export function canvasPalette(theme: Theme): CanvasPalette {
  return theme === "dark"
    ? { grid: "rgba(214, 224, 244, 0.26)", blockedFill: "rgba(255, 120, 145, 0.28)", blockedLine: "rgba(255, 140, 160, 0.7)", emptyTile: "#232b3c" }
    : { grid: "rgba(61, 72, 61, 0.16)", blockedFill: "rgba(197, 62, 79, 0.24)", blockedLine: "rgba(151, 35, 51, 0.5)", emptyTile: "#9aa9c8" };
}
