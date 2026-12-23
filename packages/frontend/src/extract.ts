import type {
  ByteSource,
  ExtractRules,
  UnityPackageIndex,
  UnityPackageIndexEntry,
} from "@upi/core";
import { planExtract, safeSegments, skipsEntry, streamAssets, writesMeta } from "@upi/core";

/**
 * Extraction of a whole package to a target: directories and .meta
 * sidecars from the streamed index, asset bytes chunk-wise through one
 * streamAssets pass -- never a whole asset in memory. The target is the
 * File System Access API on supporting browsers; tests drive the same
 * driver against in-memory targets.
 */

/** One write target; paths arrive as sanitized segments. The target must
 * create missing parent directories for the paths it writes. */
export interface ExtractTarget {
  /** Create a directory under the target root; no-op when it exists. */
  makeDir(segments: string[]): Promise<void>;
  /** Write a whole small file (meta sidecars and small assets). */
  writeFile(segments: string[], data: Uint8Array): Promise<void>;
  /** Write a file chunk-wise; returns the byte count written. */
  streamFile(segments: string[], content: AsyncIterable<Uint8Array>): Promise<number>;
}

export interface ExtractProgress {
  filesWritten: number;
  directoriesCreated: number;
  metaFilesWritten: number;
  bytesWritten: number;
  /** Pathnames skipped because they would escape the target root. */
  skippedUnsafe: string[];
  /** Project settings files left out (see includeProjectSettings). */
  skippedProjectSettings: string[];
  /** Files written without their .meta, because its GUID is invalid. */
  skippedMetas: string[];
}

export interface ExtractProgressEvent {
  filesWritten: number;
  totalFiles: number;
  bytesWritten: number;
  totalBytes: number;
  currentPath: string;
}

export interface ExtractOptions extends ExtractRules {
  signal?: AbortSignal;
  onProgress?: (event: ExtractProgressEvent) => void;
}

/** What the user has to decide before an extraction writes anything. */
export interface ExtractRequest {
  fileName: string;
  /** Project settings files in the package. */
  projectSettings: string[];
  /** Files already in the target, project settings included. */
  existing: string[];
  /** False for the zip download, which cannot replace anything. */
  checksExisting: boolean;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Extraction canceled.", "AbortError");
  }
}

async function* abortableContent(
  content: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  for await (const chunk of content) {
    throwIfAborted(signal);
    yield chunk;
  }
  throwIfAborted(signal);
}

/** The meta sidecar path for a file or folder: next to it, like Unity. */
function metaSegments(segments: string[]): string[] {
  const name = segments[segments.length - 1] ?? "";
  return [...segments.slice(0, -1), `${name}.meta`];
}

/**
 * Extract a package to a target. Directory entries and their metas come
 * from the index; assets stream through one pass, written chunk-wise, so
 * peak memory never scales with package or asset size.
 */
export async function extractPackageTo(
  index: UnityPackageIndex,
  source: ByteSource,
  target: ExtractTarget,
  options?: ExtractOptions,
): Promise<ExtractProgress> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const plan = planExtract(index.entries, options);
  const files = index.entries.filter((entry) => !entry.isDirectory && !skipsEntry(entry, options));
  const totalBytes = files.reduce((sum, entry) => sum + entry.size, 0);
  const progress: ExtractProgress = {
    filesWritten: 0,
    directoriesCreated: 0,
    metaFilesWritten: 0,
    bytesWritten: 0,
    skippedUnsafe: [],
    skippedProjectSettings: plan.skippedProjectSettings,
    skippedMetas: plan.skippedMetas,
  };
  const byGuid = new Map<string, UnityPackageIndexEntry>();
  for (const entry of index.entries) {
    byGuid.set(entry.guid, entry);
  }
  const reportedUnsafe = new Set<string>();
  const reportUnsafe = (pathname: string): void => {
    if (!reportedUnsafe.has(pathname)) {
      reportedUnsafe.add(pathname);
      progress.skippedUnsafe.push(pathname);
    }
  };

  for (const entry of index.entries) {
    throwIfAborted(signal);
    if (!entry.isDirectory || skipsEntry(entry, options)) {
      continue;
    }
    const segments = safeSegments(entry.pathname);
    if (segments === undefined || segments.length === 0) {
      reportUnsafe(entry.pathname);
      continue;
    }
    await target.makeDir(segments);
    progress.directoriesCreated += 1;
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await target.writeFile(metaSegments(segments), entry.meta);
      progress.metaFilesWritten += 1;
    }
  }

  for await (const asset of streamAssets(source)) {
    throwIfAborted(signal);
    const entry = byGuid.get(asset.guid);
    if (entry === undefined || entry.isDirectory || skipsEntry(entry, options)) {
      continue;
    }
    const segments = safeSegments(entry.pathname);
    if (segments === undefined || segments.length === 0) {
      reportUnsafe(entry.pathname);
      continue;
    }
    // Intermediate folders (a file's parent without its own directory
    // entry) exist only implicitly in the package layout.
    await target.makeDir(segments.slice(0, -1));
    const content = signal === undefined ? asset.content : abortableContent(asset.content, signal);
    progress.bytesWritten += await target.streamFile(segments, content);
    throwIfAborted(signal);
    progress.filesWritten += 1;
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await target.writeFile(metaSegments(segments), entry.meta);
      progress.metaFilesWritten += 1;
    }
    options?.onProgress?.({
      filesWritten: progress.filesWritten,
      totalFiles: files.length,
      bytesWritten: progress.bytesWritten,
      totalBytes,
      currentPath: entry.pathname,
    });
  }

  return progress;
}

/* File System Access target ---------------------------------------------- */

/*
 * Structural types for exactly the File System Access surface used here.
 * lib.dom's coverage of the draft API is uneven, so the boundary keeps its
 * own minimal shape; the browser's real handles satisfy it structurally.
 */
export interface DirectoryHandle {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
}

export interface FileHandle {
  createWritable(): Promise<WritableFileStream>;
}

export interface WritableFileStream {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  /** Discard everything written in this stream (partial file protection). */
  abort(): Promise<void>;
}

export interface PickerOptions {
  mode?: "read" | "readwrite";
}

export type DirectoryPicker = (options?: PickerOptions) => Promise<DirectoryHandle>;

/** The browser's showDirectoryPicker, or undefined where it is missing. */
export function directoryPicker(): DirectoryPicker | undefined {
  const candidate = (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  return typeof candidate === "function" ? (candidate as DirectoryPicker) : undefined;
}

/** The given output paths that already exist under the picked directory. */
export async function existingPaths(root: DirectoryHandle, paths: string[]): Promise<string[]> {
  const dirs = new Map<string, Promise<DirectoryHandle | undefined>>();
  const absent = (error: unknown): undefined => {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return undefined;
    }
    throw error;
  };
  function dirFor(segments: string[]): Promise<DirectoryHandle | undefined> {
    const name = segments[segments.length - 1];
    if (name === undefined) {
      return Promise.resolve(root);
    }
    const key = segments.join("/");
    let dir = dirs.get(key);
    if (dir === undefined) {
      dir = dirFor(segments.slice(0, -1)).then((parent) =>
        parent?.getDirectoryHandle(name).catch(absent),
      );
      dirs.set(key, dir);
    }
    return dir;
  }
  const existing: string[] = [];
  for (const path of paths) {
    const segments = path.split("/");
    const parent = await dirFor(segments.slice(0, -1));
    const name = segments[segments.length - 1] ?? "";
    if ((await parent?.getFileHandle(name).catch(absent)) !== undefined) {
      existing.push(path);
    }
  }
  return existing;
}

/**
 * An ExtractTarget over a picked directory. Directory handles are cached
 * per path, so repeated files in the same folder do not walk the tree.
 */
export function fsAccessTarget(root: DirectoryHandle): ExtractTarget {
  const dirs = new Map<string, DirectoryHandle>();

  async function dirFor(segments: string[]): Promise<DirectoryHandle> {
    let handle = root;
    let path = "";
    for (const segment of segments) {
      const nextPath = path.length === 0 ? segment : `${path}/${segment}`;
      let next = dirs.get(nextPath);
      if (next === undefined) {
        next = await handle.getDirectoryHandle(segment, { create: true });
        dirs.set(nextPath, next);
      }
      handle = next;
      path = nextPath;
    }
    return handle;
  }

  async function writableFor(segments: string[]): Promise<WritableFileStream> {
    const name = segments[segments.length - 1];
    if (segments.length === 0 || name === undefined) {
      throw new Error("The extraction target path is empty.");
    }
    const dir = await dirFor(segments.slice(0, -1));
    const file = await dir.getFileHandle(name, { create: true });
    return file.createWritable();
  }

  return {
    async makeDir(segments) {
      await dirFor(segments);
    },
    async writeFile(segments, data) {
      const writable = await writableFor(segments);
      await writable.write(data);
      await writable.close();
    },
    async streamFile(segments, content) {
      const writable = await writableFor(segments);
      let bytes = 0;
      try {
        for await (const chunk of content) {
          await writable.write(chunk);
          bytes += chunk.length;
        }
      } catch (error) {
        await writable.abort();
        throw error;
      }
      await writable.close();
      return bytes;
    },
  };
}
