import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/core";
import { assignBlockIds } from "./text-core.ts";

// Curated language set — keeps the bundle (and APK) small vs. the all-languages
// default. Add more here if review targets need them.
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import markdown from "highlight.js/lib/languages/markdown";
import java from "highlight.js/lib/languages/java";
import go from "highlight.js/lib/languages/go";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";

for (const [name, lang] of Object.entries({
  javascript, typescript, python, json, bash, xml, css, markdown, java, go, sql, yaml,
})) {
  hljs.registerLanguage(name, lang);
}
hljs.registerAliases(["js"], { languageName: "javascript" });
hljs.registerAliases(["ts"], { languageName: "typescript" });
hljs.registerAliases(["py"], { languageName: "python" });
hljs.registerAliases(["sh", "shell", "zsh"], { languageName: "bash" });
hljs.registerAliases(["html"], { languageName: "xml" });
hljs.registerAliases(["yml"], { languageName: "yaml" });

// markdown-it with HTML disabled (blocks the XSS the test doc jokes about) and a
// custom fence renderer that emits a line-numbered, hljs-highlighted code block.
export function createMarkdown(): MarkdownIt {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: false,
  });
  md.renderer.rules.fence = renderFence;
  return md;
}

const renderFence: NonNullable<MarkdownIt["renderer"]["rules"]["fence"]> = (tokens, idx) => {
  const token = tokens[idx];
  const code = token.content.replace(/\n$/, "");
  const lang = (token.info || "").trim().split(/\s+/)[0] || "";

  let highlighted: string;
  let langClass = "";
  if (lang && hljs.getLanguage(lang)) {
    highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    langClass = ` language-${lang}`;
  } else {
    highlighted = hljs.highlightAuto(code).value;
  }

  const lineCount = code.length === 0 ? 1 : code.split("\n").length;
  // Each number is its own clickable element (code-line comments, T-5). The
  // gutter is a sibling of <code>, so these never enter the code's textContent.
  const gutter = Array.from(
    { length: lineCount },
    (_, i) => `<span class="ml-gutter-line" data-line="${i + 1}">${i + 1}</span>`,
  ).join("");

  return (
    `<div class="ml-codeblock" data-ml-code="1">` +
    `<div class="ml-gutter" aria-hidden="true">${gutter}</div>` +
    `<div class="ml-scroll"><pre class="ml-pre"><code class="hljs${langClass}">${highlighted}</code></pre></div>` +
    `</div>`
  );
};

const md = createMarkdown();

/** Render markdown `source` into `container` and assign stable block ids. */
export function renderMarkdown(container: HTMLElement, source: string): void {
  container.innerHTML = md.render(source);
  assignBlockIds(container);
}
