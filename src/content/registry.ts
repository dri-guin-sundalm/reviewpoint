import type { ContentType } from "../types.ts";
import { renderMarkdown } from "./markdown.ts";

// Text documents are rendered by the app itself and get inline <mark> highlights.
// Visual documents (html/pdf) are NOT here — they keep their original rendering
// and are handled by src/visual/ with a non-invasive overlay instead.
export type Renderer = (container: HTMLElement, source: string) => void;

const TEXT_RENDERERS: Partial<Record<ContentType, Renderer>> = {
  markdown: renderMarkdown,
};

export function rendererFor(type: ContentType): Renderer {
  return TEXT_RENDERERS[type] ?? renderMarkdown;
}

export const CONTENT_LABEL: Record<ContentType, string> = {
  markdown: "MD",
  html: "HTML",
  pdf: "PDF",
};

/** Accept-string for the file picker across all supported content types. */
export const CONTENT_ACCEPT =
  ".md,.markdown,.txt,.html,.htm,.pdf,text/markdown,text/html,text/plain,application/pdf";

/** Infer a content type from a filename; defaults to markdown. */
export function contentTypeFromFilename(name: string): ContentType {
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.html?$/i.test(name)) return "html";
  return "markdown";
}

/** Strip the known content extension from a filename for use as a doc title. */
export function titleFromFilename(name: string): string {
  return name.replace(/\.(md|markdown|txt|html?|htm|pdf)$/i, "");
}
