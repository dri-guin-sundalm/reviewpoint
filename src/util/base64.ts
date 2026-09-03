/**
 * Blob → data: URL, without FileReader (not available in the Node test
 * environment). `btoa` is global in both browsers and modern Node, so this
 * works in both without an environment check; a Buffer fallback covers any
 * runtime where it isn't.
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000; // avoid call-stack limits from spreading huge arrays
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const base64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return `data:${blob.type || "image/png"};base64,${base64}`;
}

/** Inverse of blobToDataUrl. Synchronous — atob doesn't need an event loop turn. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64 = ""] = dataUrl.split(",");
  const mime = /^data:(.*?);base64$/.exec(header)?.[1] || "application/octet-stream";
  const binary = typeof atob === "function" ? atob(base64) : Buffer.from(base64, "base64").toString("binary");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
