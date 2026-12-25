import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync, readdirSync } from "node:fs";
import { lstat, mkdir, rename, rm, stat } from "node:fs/promises";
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
  constructor(
    readonly paths: string[],
    outcome = "Nothing was written.",
  ) {
    super(`${paths.length} files already exist in the target directory. ${outcome}`);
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
 * go to a temporary file beside the target that then takes its name, so the
 * target never holds part of a file and a link there is replaced, not written
 * through. Unity ignores the temporary file, as its name starts with a dot.
 * Without `replace`, a target that exists by then makes it throw.
 */
export async function writeStreamed(
  target: string,
  content: AsyncIterable<Uint8Array>,
  replace = true,
): Promise<number> {
  const temporary = join(dirname(target), `.unpackage-${randomUUID()}.tmp`);
  const out = createWriteStream(temporary);
  const done = finished(out);
  // A write can fail while the next chunk is awaited, before anything awaits done.
  done.catch(() => undefined);
  let bytes = 0;
  try {
    for await (const chunk of content) {
      if (out.errored) {
        throw out.errored;
      }
      if (!out.write(chunk)) {
        await once(out, "drain");
      }
      bytes += chunk.length;
    }
    out.end();
    await done;
    // A file made between this check and the rename is still replaced: Node has
    // no rename that refuses an existing target.
    if (!replace && (await lstat(target).catch(() => undefined)) !== undefined) {
      throw new ExistingFilesError([target], "They were not replaced.");
    }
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
 * A package whose archive repeats an asset member writes that path once per
 * member; the counts are of the files left on disk.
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
  // Like writeStreamed, but a file that appeared since the check above is kept
  // and named as that check names it.
  const write = async (
    target: string,
    content: AsyncIterable<Uint8Array>,
    replace = options.overwrite === true,
  ): Promise<number> => {
    try {
      return await writeStreamed(target, content, replace);
    } catch (error) {
      if (!(error instanceof ExistingFilesError)) {
        throw error;
      }
      const name = relative(root, target).split(sep).join("/");
      throw new ExistingFilesError([name], "They were not replaced; other files were written.");
    }
  };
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

  // Planning cannot see the 8.3 alias of a file or folder that the extraction
  // itself creates, so each path is checked again just before it is written.
  const reportedUnstorable = new Set(result.skippedUnstorable);
  const storableNow = (pathname: string): boolean => {
    if (canStore(root, safeSegments(pathname) ?? [])) {
      return true;
    }
    if (!reportedUnstorable.has(pathname)) {
      reportedUnstorable.add(pathname);
      result.skippedUnstorable.push(pathname);
    }
    return false;
  };

  for (const entry of index.entries) {
    if (!entry.isDirectory || !entries.has(entry) || !storableNow(entry.pathname)) {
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
      await write(`${target}.meta`, single(entry.meta));
      result.metaFilesWritten += 1;
    }
  }

  // Size of each file as last written.
  const sizes = new Map<UnityPackageIndexEntry, number>();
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
    const earlier = sizes.get(entry);
    if (earlier === undefined && !storableNow(entry.pathname)) {
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    // A repeated asset member replaces what this run wrote.
    const size = await write(target, asset.content, earlier === undefined ? undefined : true);
    sizes.set(entry, size);
    result.bytesWritten += size - (earlier ?? 0);
    if (earlier !== undefined) {
      continue;
    }
    result.filesWritten += 1;
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await write(`${target}.meta`, single(entry.meta));
      result.metaFilesWritten += 1;
    }
  }

  return result;
}
