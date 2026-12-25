import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync, readdirSync } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import type {
  ByteSource,
  ExtractOmissions,
  ExtractRules,
  UnityPackageIndex,
  UnityPackageIndexEntry,
} from "@upi/core";
import {
  isWindowsSafeName,
  looksLikeShortName,
  planExtract,
  safeSegments,
  scanUnityPackage,
  streamAssets,
  writesMeta,
} from "@upi/core";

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

export interface ExtractOptions extends ExtractRules {
  /** Replace files that already exist. Default false: extractFile throws
   * ExistingFilesError before it writes anything. */
  overwrite?: boolean;
}

/** The extraction would replace files, and overwrite was not set. */
export class ExistingFilesError extends Error {
  override name = "ExistingFilesError";
  constructor(readonly paths: string[]) {
    super(`${paths.length} files already exist in the target directory. Nothing was written.`);
  }
}

export interface ExtractResult extends ExtractOmissions {
  root: string;
  filesWritten: number;
  directoriesCreated: number;
  metaFilesWritten: number;
  bytesWritten: number;
}

/** True when a segment is the 8.3 alias of an existing file or folder that has
 * another name: "PROJEC~1" opens "ProjectSettings". */
function usesShortName(root: string, segments: string[]): boolean {
  return segments.some((segment, index) => {
    if (!looksLikeShortName(segment)) {
      return false;
    }
    const parent = join(root, ...segments.slice(0, index));
    return (
      existsSync(join(parent, segment)) &&
      !readdirSync(parent).some((name) => name.toLowerCase() === segment.toLowerCase())
    );
  });
}

/** Whether this system stores the path under root with exactly these names. */
function canStore(root: string, segments: string[]): boolean {
  return (
    process.platform !== "win32" ||
    (segments.every(isWindowsSafeName) && !usesShortName(root, segments))
  );
}

async function existingFiles(root: string, paths: string[]): Promise<string[]> {
  const existing: string[] = [];
  for (const path of paths) {
    const target = safeJoin(root, path);
    if (target !== undefined && (await stat(target).catch(() => undefined)) !== undefined) {
      existing.push(path);
    }
  }
  return existing;
}

/**
 * Resolve a package pathname under root, or undefined when the path would
 * escape the target directory (e.g. via "..").
 */
export function safeJoin(root: string, pathname: string): string | undefined {
  const rootResolved = resolve(root);
  const segments = safeSegments(pathname);
  if (segments === undefined) {
    return undefined;
  }
  const target = resolve(rootResolved, ...segments);
  // Not a prefix test: a root like "E:\\" already ends with the separator.
  const inside = relative(rootResolved, target);
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return undefined;
  }
  return target;
}

/**
 * Write a file chunk-wise, honoring backpressure; returns its size. The bytes
 * go to a temporary file beside the target that then takes its name, so a
 * write that fails leaves an existing file as it was. Unity ignores the
 * temporary file, as its name starts with a dot.
 */
export async function writeStreamed(
  target: string,
  content: AsyncIterable<Uint8Array>,
): Promise<number> {
  const temporary = join(dirname(target), `.upi-${randomUUID()}.tmp`);
  const out = createWriteStream(temporary);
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
    await rename(temporary, target);
    return bytes;
  } catch (error) {
    out.destroy();
    await done.catch(() => undefined);
    await rm(temporary, { force: true });
    throw error;
  }
}

async function* single(data: Uint8Array): AsyncGenerator<Uint8Array> {
  yield data;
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
  const root = resolve(outDir);
  const source = await fileSource(path);
  const index = await scanUnityPackage(source);
  const { entries, outputPaths, ...omissions } = planExtract(index.entries, options, (segments) =>
    canStore(root, segments),
  );
  if (options.overwrite !== true) {
    const existing = await existingFiles(root, outputPaths);
    if (existing.length > 0) {
      throw new ExistingFilesError(existing);
    }
  }
  await mkdir(root, { recursive: true });
  const result: ExtractResult = {
    root,
    filesWritten: 0,
    directoriesCreated: 0,
    metaFilesWritten: 0,
    bytesWritten: 0,
    ...omissions,
  };

  const reportedUnsafe = new Set(result.skippedUnsafe);
  const reportUnsafe = (pathname: string): void => {
    if (reportedUnsafe.has(pathname)) {
      return;
    }
    reportedUnsafe.add(pathname);
    result.skippedUnsafe.push(pathname);
  };

  const byContainer = new Map<string, UnityPackageIndexEntry>();
  for (const entry of index.entries) {
    byContainer.set(entry.container, entry);
  }

  for (const entry of index.entries) {
    if (!entry.isDirectory || !entries.has(entry)) {
      continue;
    }
    const target = safeJoin(root, entry.pathname);
    if (target === undefined) {
      reportUnsafe(entry.pathname);
      continue;
    }
    await mkdir(target, { recursive: true });
    result.directoriesCreated += 1;
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await writeStreamed(`${target}.meta`, single(entry.meta));
      result.metaFilesWritten += 1;
    }
  }

  for await (const asset of streamAssets(source)) {
    const entry = byContainer.get(asset.container);
    if (entry === undefined || entry.isDirectory || !entries.has(entry)) {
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
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await writeStreamed(`${target}.meta`, single(entry.meta));
      result.metaFilesWritten += 1;
    }
  }

  return result;
}
