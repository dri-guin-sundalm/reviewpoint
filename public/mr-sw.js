/**
 * MarkReview asset service worker.
 *
 * Serves the files of a folder-opened document under a virtual path so the
 * reviewed document loads through REAL URLs on our own origin. That is what
 * makes multi-file projects work: ES module import chains, `url()` inside CSS,
 * and root-absolute paths all resolve normally — none of which survive the
 * blob-URL rewriting fallback.
 *
 * Files live in Cache Storage rather than worker memory: a service worker is
 * terminated whenever it goes idle, which would drop an in-memory map between
 * mounting a document and the iframe requesting its assets.
 */
const CACHE = "markreview-doc-assets";
const VIRTUAL = "/__mrdoc/";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** The `/…/__mrdoc/<docId>/` prefix a pathname belongs to, or null. */
function rootOf(pathname) {
  const i = pathname.indexOf(VIRTUAL);
  if (i === -1) return null;
  const docId = pathname.slice(i + VIRTUAL.length).split("/")[0];
  if (!docId) return null;
  return pathname.slice(0, i + VIRTUAL.length) + docId + "/";
}

/**
 * Which document a request belongs to.
 *
 * A build output references assets from the site root ("/assets/x.js"), and a
 * module loaded from there imports further chunks relative to ITS url — so by
 * the second hop both the path and the referrer have lost the virtual prefix.
 * The requesting client (the framed window) keeps it, so ask that instead.
 */
async function rootForRequest(event) {
  const id = event.clientId || event.resultingClientId;
  if (id) {
    try {
      const client = await self.clients.get(id);
      const root = client && rootOf(new URL(client.url).pathname);
      if (root) return root;
    } catch {
      /* fall through to referrer */
    }
  }
  if (event.request.referrer) {
    try {
      return rootOf(new URL(event.request.referrer).pathname);
    } catch {
      /* ignore */
    }
  }
  return null;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isVirtual = url.pathname.includes(VIRTUAL);
  // Never take over the app's own page loads; only reviewed documents.
  if (!isVirtual && event.request.mode === "navigate") return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);

      let key = isVirtual ? url.pathname : null;
      if (!key) {
        const root = await rootForRequest(event);
        // Not from a reviewed document — this is the app's own asset.
        if (!root) return fetch(event.request);
        key = root + url.pathname.replace(/^\/+/, "");
      }

      // Query strings / cache-busting suffixes still hit the stored file.
      const hit = await cache.match(key);
      if (hit) return hit;

      // Unknown path inside a document: for a navigation this is client-side
      // routing, so serve the entry document rather than a 404.
      if (event.request.mode === "navigate") {
        const root = rootOf(key);
        const entry = root && (await cache.match(root + "index.html"));
        if (entry) return entry;
      }

      if (isVirtual) {
        return new Response(`MarkReview: not found — ${key}`, {
          status: 404,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      return fetch(event.request);
    })(),
  );
});
