import { useMemo, type HTMLAttributes } from "react";
import { renderMarkdown } from "./markdown";
import "katex/dist/katex.min.css";
import "./styles.css";

export interface MarkdownContentProps extends Omit<HTMLAttributes<HTMLDivElement>, "children" | "dangerouslySetInnerHTML"> {
  source: string;
  "data-testid"?: string;
}

export function MarkdownContent({ source, className = "", ...props }: MarkdownContentProps) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  return <div {...props} className={`markdown-body ${className}`.trim()} dangerouslySetInnerHTML={{ __html: html }} />;
}
