import { Brush, Eraser, Grid3X3, Hand, MapPin, MousePointer2, Square, type LucideIcon } from "lucide-react";
import type { EditorTool } from "../model/types";

export interface ToolMeta {
  tool: EditorTool;
  key: string;
  icon: LucideIcon;
  nameEn: string;
  nameZh: string;
  /** Only tools whose shortcut reads naturally inside the English name underline in place. */
  inline: boolean;
}

/** Single source for toolbar labels, shortcuts, keyboard bindings and the help table. */
export const TOOL_META: readonly ToolMeta[] = [
  { tool: "select", key: "V", icon: MousePointer2, nameEn: "Select", nameZh: "选择", inline: false },
  { tool: "brush", key: "B", icon: Brush, nameEn: "Brush", nameZh: "画笔", inline: true },
  { tool: "eraser", key: "E", icon: Eraser, nameEn: "Eraser", nameZh: "橡皮", inline: true },
  { tool: "rectangle", key: "R", icon: Square, nameEn: "Rectangle", nameZh: "矩形", inline: true },
  { tool: "fill", key: "F", icon: Hand, nameEn: "Fill", nameZh: "填充", inline: true },
  { tool: "collision", key: "C", icon: Grid3X3, nameEn: "Collision", nameZh: "障碍", inline: true },
  { tool: "event", key: "N", icon: MapPin, nameEn: "Event", nameZh: "互动点", inline: false },
  { tool: "zone", key: "Z", icon: Square, nameEn: "Zone", nameZh: "区域", inline: false },
];

export const TOOL_KEY_MAP: Record<string, EditorTool> = Object.fromEntries(
  TOOL_META.map((meta) => [meta.key.toLowerCase(), meta.tool]),
);

export function toolName(meta: ToolMeta, locale: "zh" | "en"): string {
  return locale === "zh" ? meta.nameZh : meta.nameEn;
}

export interface ShortcutParts { prefix: string; key: string; suffix: string }

/** Prefix/key/suffix let the toolbar underline only the shortcut character. */
export function toolShortcutParts(meta: ToolMeta, locale: "zh" | "en"): ShortcutParts {
  const name = toolName(meta, locale);
  const index = locale === "en" && meta.inline ? name.toUpperCase().indexOf(meta.key.toUpperCase()) : -1;
  if (index >= 0) return { prefix: name.slice(0, index), key: name[index], suffix: name.slice(index + 1) };
  return { prefix: `${name} (`, key: meta.key, suffix: ")" };
}

export function toolLabel(meta: ToolMeta, locale: "zh" | "en"): string {
  const { prefix, key, suffix } = toolShortcutParts(meta, locale);
  return `${prefix}${key}${suffix}`;
}

export function toolShortcutLine(locale: "zh" | "en"): string {
  return TOOL_META.map((meta) => `${toolName(meta, locale)} (${meta.key})`).join(" · ");
}
