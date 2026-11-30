import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { UnityPackage } from "@upi/core";
import { parseUnityPackage } from "@upi/core";

/**
 * Headless Node surface over @upi/core: file-backed inspection and
 * extraction with Unity-style .meta sidecars.
 */

export async function inspectFile(path: string): Promise<UnityPackage> {
  const buffer = await readFile(path);
  return parseUnityPackage(new Uint8Array(buffer));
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

export async function extractPackage(
  pkg: UnityPackage,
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

  for (const entry of pkg.entries) {
    if (!entry.isDirectory) {
      continue;
    }
    const target = safeJoin(root, entry.pathname);
    if (target === undefined) {
      result.skippedUnsafe.push(entry.pathname);
      continue;
    }
    await mkdir(target, { recursive: true });
    result.directoriesCreated += 1;
    if (writeMeta && entry.meta !== undefined) {
      await writeFile(`${target}.meta`, entry.meta);
      result.metaFilesWritten += 1;
    }
  }

  for (const entry of pkg.entries) {
    if (entry.isDirectory) {
      continue;
    }
    const target = safeJoin(root, entry.pathname);
    if (target === undefined) {
      result.skippedUnsafe.push(entry.pathname);
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.asset);
    result.filesWritten += 1;
    result.bytesWritten += entry.asset.length;
    if (writeMeta && entry.meta !== undefined) {
      await writeFile(`${target}.meta`, entry.meta);
      result.metaFilesWritten += 1;
    }
  }

  return result;
}
