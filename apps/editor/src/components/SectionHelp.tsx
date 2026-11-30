import { HelpCircle } from "lucide-react";
import { useEditorI18n } from "../i18n/editorStrings";

/** 公开文档入口；保留稳定 test id，路径指向独立 Docusaurus 站点。 */
export type DocsHelpAnchor =
  | "editor" | "editor-map" | "editor-collision" | "editor-tools"
  | "editor-events" | "editor-assets" | "editor-save" | "editor-publish"
  | "editor-preview" | "editor-new" | "classic";

const DOCS_HELP_PATHS: Record<DocsHelpAnchor, string> = {
  editor: "/docs/guide/editor",
  "editor-map": "/docs/editor/map",
  "editor-collision": "/docs/editor/collision",
  "editor-tools": "/docs/editor/tools",
  "editor-events": "/docs/editor/events",
  "editor-assets": "/docs/editor/assets",
  "editor-save": "/docs/editor/save",
  "editor-publish": "/docs/editor/publish",
  "editor-preview": "/docs/editor/preview",
  "editor-new": "/docs/editor/new",
  classic: "/docs/guide/classic",
};

interface SectionHelpProps {
  anchor: DocsHelpAnchor;
  section: string;
  showLabel?: boolean;
}

/** 在新标签打开独立文档页，当前编辑器草稿不受影响。 */
export function SectionHelp({ anchor, section, showLabel = false }: SectionHelpProps) {
  const { tx } = useEditorI18n();
  const docs = tx("cx.help.docs");
  return (
    <a
      className={`section-help${showLabel ? " is-text" : ""}`}
      href={DOCS_HELP_PATHS[anchor]}
      target="_blank"
      rel="noreferrer"
      aria-label={tx("cx.help.section", { section })}
      title={`${docs} · ${section}`}
      data-testid={`help-${anchor}`}
    >
      <HelpCircle size={14} aria-hidden="true" />
      {showLabel && <span className="section-help-label">{docs}</span>}
    </a>
  );
}
