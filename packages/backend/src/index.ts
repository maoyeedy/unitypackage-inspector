import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { scanUnityPackage, streamAssets } from "@upi/core";

/**
 * Headless Node surface over @upi/core: file-backed inspection and
 * extraction with Unity-style .meta sidecars.
 */

/**
 * Open a re-openable byte source over a file: every open() call starts a
 * fresh read stream, which is what the multi-pass streaming API needs.
 */
async function fileSource(path: string): Promise<ByteSource> {
  const info = await stat(path);
  return {
    size: info.size,
    open: () => Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>,
  };
}

/**
 * Scan a .unitypackage without buffering it: one streaming pass keeps only
 * the small members (pathname, meta, preview, icon, manifest) plus asset
 * sizes, so peak memory does not grow with the package.
 */
export async function inspectFile(path: string): Promise<UnityPackageIndex> {
  return scanUnityPackage(await fileSource(path));
}

export interface ExtractOptions {
  /** Write .meta sidecar files next to extracted assets. Default true. */
  writeMeta?: boolean;
}

export interface ExtractResult {
  root: string;
  filesWritten: number;
  directoriesCreated: number;
  metaFilesWritten: number;
  bytesWritten: number;
  /** Pathnames skipped because they escape the target directory. */
  skippedUnsafe: string[];
}

/**
 * Resolve a package pathname under root, or undefined when the path would
 * escape the target directory (e.g. via "..").
 */
export function safeJoin(root: string, pathname: string): string | undefined {
  const rootResolved = resolve(root);
  const segments = pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    return undefined;
  }
  const target = resolve(rootResolved, ...segments);
  if (target !== rootResolved && !target.startsWith(`${rootResolved}${sep}`)) {
    return undefined;
  }
  return target;
}

/** Write a streamed asset to disk, honoring backpressure; returns its size. */
async function writeStreamed(target: string, content: AsyncIterable<Uint8Array>): Promise<number> {
  const out = createWriteStream(target);
  const done = finished(out);
  let bytes = 0;
  try {
    for await (const chunk of content) {
      if (!out.write(chunk)) {
        await once(out, "drain");
      }
      bytes += chunk.length;
    }
    out.end();
    await done;
    return bytes;
  } catch (error) {
    out.destroy();
    await done.catch(() => undefined);
    throw error;
  }
}

/**
 * Extract a .unitypackage to a directory without ever holding an asset in
 * memory: one scan pass for directories and .meta sidecars, then one
 * streaming pass over the assets, written chunk-wise as they arrive.
 *
 * filesWritten and bytesWritten count asset members, so a package whose
 * archive repeats a GUID container writes that path once per member and
 * counts each write.
 */
export async function extractFile(
  path: string,
  outDir: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const writeMeta = options.writeMeta ?? true;
  const root = resolve(outDir);
  await mkdir(root, { recursive: true });
  const result: ExtractResult = {
    root,
    filesWritten: 0,
    directoriesCreated: 0,
    metaFilesWritten: 0,
    bytesWritten: 0,
    skippedUnsafe: [],
  };

  const source = await fileSource(path);
  const index = await scanUnityPackage(source);

  const reportedUnsafe = new Set<string>();
  const reportUnsafe = (pathname: string): void => {
    if (reportedUnsafe.has(pathname)) {
      return;
    }
    reportedUnsafe.add(pathname);
    result.skippedUnsafe.push(pathname);
  };

  const byGuid = new Map<string, UnityPackageIndexEntry>();
  for (const entry of index.entries) {
    byGuid.set(entry.guid, entry);
  }

  for (const entry of index.entries) {
    if (!entry.isDirectory) {
      continue;
    }
    const target = safeJoin(root, entry.pathname);
    if (target === undefined) {
      reportUnsafe(entry.pathname);
      continue;
    }
    await mkdir(target, { recursive: true });
    result.directoriesCreated += 1;
    if (writeMeta && entry.meta !== undefined) {
      await writeFile(`${target}.meta`, entry.meta);
      result.metaFilesWritten += 1;
    }
  }

  for await (const asset of streamAssets(source)) {
    const entry = byGuid.get(asset.guid);
    if (entry === undefined || entry.isDirectory) {
      continue;
    }
    const target = safeJoin(root, entry.pathname);
    if (target === undefined) {
      reportUnsafe(entry.pathname);
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    result.bytesWritten += await writeStreamed(target, asset.content);
    result.filesWritten += 1;
    if (writeMeta && entry.meta !== undefined) {
      await writeFile(`${target}.meta`, entry.meta);
      result.metaFilesWritten += 1;
    }
  }

  return result;
}
