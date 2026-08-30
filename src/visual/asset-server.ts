import type { AssetMap } from "../types.ts";

// Client side of public/mr-sw.js. Publishes a document's files into Cache
// Storage under a virtual path, so the reviewed document can be loaded by a
// real same-origin URL instead of srcdoc + blob rewriting.

const CACHE = "markreview-doc-assets";
const VIRTUAL = "__mrdoc";

/** Directory the app is served from ("/" or "/some/subpath/"). */
function baseDir(): string {
  return location.pathname.replace(/[^/]*$/, "");
}

function virtualRoot(docId: string): string {
  return `${baseDir()}${VIRTUAL}/${docId}/`;
}

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  pdf: "application/pdf",
};

function mimeFor(path: string, blob: Blob): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  // The browser's own type is often empty for folder picks, and wrong for .js
  // on some platforms — prefer our extension map and fall back to the blob.
  return MIME[ext] ?? (blob.type || "application/octet-stream");
}

let registration: Promise<boolean> | null = null;

/**
 * Register the asset worker once. Returns false when unavailable — insecure
 * context, an Android WebView on file://, or a browser with SW disabled — in
 * which case callers fall back to srcdoc rendering.
 */
export function ensureAssetServer(): Promise<boolean> {
  if (registration) return registration;
  registration = (async () => {
    if (!("serviceWorker" in navigator) || !("caches" in window)) return false;
    if (!window.isSecureContext) return false;
    try {
      const dir = baseDir();
      await navigator.serviceWorker.register(new URL("mr-sw.js", `${location.origin}${dir}`), {
        scope: dir,
      });
      await navigator.serviceWorker.ready;
      return true;
    } catch {
      return false;
    }
  })();
  return registration;
}

export interface PublishedDoc {
  /** URL to point the iframe at. */
  entryUrl: string;
  /** Virtual root, for cleanup. */
  root: string;
}

/**
 * Put a document's entry HTML plus its assets into the cache and return the URL
 * to load. Paths are those recorded by the folder picker, relative to the entry.
 */
export async function publishDoc(
  docId: string,
  entryHtml: string,
  entryName: string,
  assets: AssetMap | undefined,
): Promise<PublishedDoc> {
  const root = virtualRoot(docId);
  const cache = await caches.open(CACHE);
  await purge(cache, root);

  const put = async (path: string, body: BodyInit, type: string) => {
    await cache.put(
      `${root}${path}`,
      new Response(body, { headers: { "Content-Type": type } }),
    );
  };

  // The entry is always reachable as index.html so the URL is predictable even
  // when the original file had another name.
  await put("index.html", entryHtml, MIME.html);
  if (entryName && entryName !== "index.html") await put(entryName, entryHtml, MIME.html);

  for (const [path, blob] of Object.entries(assets ?? {})) {
    await put(path, blob, mimeFor(path, blob));
  }

  return { entryUrl: `${root}index.html`, root };
}

export async function unpublishDoc(root: string): Promise<void> {
  if (!("caches" in window)) return;
  const cache = await caches.open(CACHE);
  await purge(cache, root);
}

async function purge(cache: Cache, root: string): Promise<void> {
  const keys = await cache.keys();
  await Promise.all(
    keys.filter((k) => new URL(k.url).pathname.startsWith(root)).map((k) => cache.delete(k)),
  );
}
