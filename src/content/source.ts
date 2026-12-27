import type { AssetMap } from "../types.ts";
import { hash, hashBytes } from "../util/hash.ts";

/** The reviewed material itself, independent of the review attached to it. */
export interface SourceContent {
  sourceText: string;
  sourceBlob?: Blob;
  assets?: AssetMap;
}

/**
 * Identify one version of a document. Covers whatever carries the content — the
 * bytes of a PDF, every file of a folder — so a revision is recognised even when
 * its text (or lack of it) is unchanged.
 */
export async function fingerprint({ sourceText, sourceBlob, assets }: SourceContent): Promise<string> {
  if (sourceBlob) return hashBytes(await bytesOf(sourceBlob));
  const paths = Object.keys(assets ?? {}).sort();
  if (paths.length === 0) return hash(sourceText);
  const files: string[] = [];
  for (const path of paths) files.push(`${path}:${hashBytes(await bytesOf(assets![path]))}`);
  return `${hash(sourceText)}-${hash(files.join("\n"))}`;
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}
