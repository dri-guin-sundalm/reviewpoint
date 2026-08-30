import { Capacitor } from "@capacitor/core";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/**
 * Save text out of the app. On the web this is a Blob `<a download>`. Inside the
 * Android WebView that anchor/blob download silently no-ops (T-20 symptom), so
 * there we write the file with the Filesystem plugin and open the share sheet
 * for the user to save/send it. Returns the on-device path when native.
 */
export async function downloadText(
  filename: string,
  text: string,
  mime = "text/plain",
  bom = false,
): Promise<string | null> {
  // A UTF-8 BOM forces editors that would otherwise guess EUC-KR to read Korean
  // correctly (T-15). JSON must NOT get a BOM (JSON.parse rejects it).
  const body = bom ? "﻿" + text : text;

  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: filename,
      data: body,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({ title: filename, url: uri });
    } catch {
      // User dismissed the share sheet, or sharing is unavailable — the file is
      // still written; the caller can surface the path.
    }
    return uri;
  }

  const blob = new Blob([body], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    input.click();
  });
}

export interface PickedFile {
  name: string;
  /** Text content — empty for binary picks. */
  text: string;
  /** Raw file, kept for binary formats (pdf). */
  blob: Blob;
}

/** Pick a single file, keeping both its text and its bytes. */
export function pickFile(accept: string): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      const isBinary = /\.pdf$/i.test(f.name) || f.type === "application/pdf";
      resolve({ name: f.name, text: isBinary ? "" : await f.text(), blob: f });
    };
    input.click();
  });
}

export interface PickedFolder {
  /** The entry HTML file. */
  name: string;
  text: string;
  /** Sibling files keyed by path relative to the entry file's directory. */
  assets: Record<string, Blob>;
}

/**
 * Pick a folder containing an HTML document plus its assets. `webkitdirectory`
 * is what makes a whole directory selectable; we then locate the entry .html and
 * key every other file by its path relative to that entry so `<img src="./a.png">`
 * resolves later (see HtmlSurface.inlineAssets).
 */
export function pickFolder(): Promise<PickedFolder | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) return resolve(null);

      const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      const htmlFiles = files.filter((f) => /\.html?$/i.test(f.name));
      if (htmlFiles.length === 0) return resolve(null);
      // Prefer index.html, else the shallowest html file.
      const entry =
        htmlFiles.find((f) => /(^|\/)index\.html?$/i.test(pathOf(f))) ??
        htmlFiles.sort((a, b) => pathOf(a).split("/").length - pathOf(b).split("/").length)[0];

      const entryDir = pathOf(entry).split("/").slice(0, -1).join("/");
      const prefix = entryDir ? `${entryDir}/` : "";
      const assets: Record<string, Blob> = {};
      for (const f of files) {
        if (f === entry) continue;
        const p = pathOf(f);
        if (prefix && !p.startsWith(prefix)) continue;
        assets[p.slice(prefix.length)] = f;
      }
      resolve({ name: entry.name, text: await entry.text(), assets });
    };
    input.click();
  });
}
