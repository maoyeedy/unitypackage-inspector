import type {
  ByteSource,
  ExtractOmissions,
  ExtractPlan,
  ExtractRules,
  UnityPackageIndex,
  UnityPackageIndexEntry,
} from "@upi/core";
import {
  isWindowsSafeName,
  looksLikeShortName,
  planExtract,
  safeSegments,
  streamAssets,
  writesMeta,
} from "@upi/core";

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

export interface ExtractProgress extends ExtractOmissions {
  filesWritten: number;
  directoriesCreated: number;
  metaFilesWritten: number;
  bytesWritten: number;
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

/**
 * Whether the File System Access API takes these names. Chromium refuses the
 * names Windows cannot store on every system, 8.3-style names on Windows, and
 * shortcut files (IsSafePathComponent in file_system_access_manager_impl.cc).
 */
function browserCanStore(segments: string[]): boolean {
  return segments.every(
    (name) =>
      isWindowsSafeName(name) && !looksLikeShortName(name) && !/\.(?:lnk|scf|url)$/i.test(name),
  );
}

/** What an extraction to a picked folder would write. */
export function planFolderExtract(index: UnityPackageIndex, rules?: ExtractRules): ExtractPlan {
  return planExtract(index.entries, rules, browserCanStore);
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

/** Counts the files a target has in full, .meta files included, also when the extraction stops. */
export function countWrites(target: ExtractTarget): {
  target: ExtractTarget;
  written: () => number;
} {
  const paths = new Set<string>();
  return {
    written: () => paths.size,
    target: {
      makeDir: (segments) => target.makeDir(segments),
      async writeFile(segments, data) {
        await target.writeFile(segments, data);
        paths.add(segments.join("/"));
      },
      async streamFile(segments, content) {
        const bytes = await target.streamFile(segments, content);
        paths.add(segments.join("/"));
        return bytes;
      },
    },
  };
}

/** A canceled or failed extraction has changed the folder already; the message says how far it got. */
export function stoppedMessage(head: string, written: number, total: number): string {
  return `${head.replace(/\.$/, "")}. ${written} of ${total} files were already written.`;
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
  const { entries, outputPaths: _, ...omissions } = planFolderExtract(index, options);
  const files = [...entries].filter((entry) => !entry.isDirectory);
  const totalBytes = files.reduce((sum, entry) => sum + entry.size, 0);
  const progress: ExtractProgress = {
    filesWritten: 0,
    directoriesCreated: 0,
    metaFilesWritten: 0,
    bytesWritten: 0,
    ...omissions,
  };
  const byContainer = new Map<string, UnityPackageIndexEntry>();
  for (const entry of index.entries) {
    byContainer.set(entry.container, entry);
  }
  for (const entry of index.entries) {
    throwIfAborted(signal);
    if (!entry.isDirectory || !entries.has(entry)) {
      continue;
    }
    const segments = safeSegments(entry.pathname) ?? [];
    await target.makeDir(segments);
    progress.directoriesCreated += 1;
    if (entry.meta !== undefined && writesMeta(entry, options)) {
      await target.writeFile(metaSegments(segments), entry.meta);
      progress.metaFilesWritten += 1;
    }
  }

  // Size of each file as last written: a repeated asset member rewrites it.
  const sizes = new Map<UnityPackageIndexEntry, number>();
  for await (const asset of streamAssets(source)) {
    throwIfAborted(signal);
    const entry = byContainer.get(asset.container);
    if (entry === undefined || entry.isDirectory || !entries.has(entry)) {
      continue;
    }
    const segments = safeSegments(entry.pathname) ?? [];
    // Intermediate folders (a file's parent without its own directory
    // entry) exist only implicitly in the package layout.
    await target.makeDir(segments.slice(0, -1));
    const content = signal === undefined ? asset.content : abortableContent(asset.content, signal);
    const size = await target.streamFile(segments, content);
    throwIfAborted(signal);
    const earlier = sizes.get(entry);
    sizes.set(entry, size);
    progress.bytesWritten += size - (earlier ?? 0);
    progress.filesWritten = sizes.size;
    if (earlier === undefined && entry.meta !== undefined && writesMeta(entry, options)) {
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
  removeEntry(name: string): Promise<void>;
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

  /** Writes one file. A write that stops keeps the old file, and leaves no new one behind. */
  async function writeInto<T>(
    segments: string[],
    fill: (writable: WritableFileStream) => Promise<T>,
  ): Promise<T> {
    const name = segments[segments.length - 1];
    if (segments.length === 0 || name === undefined) {
      throw new Error("The extraction target path is empty.");
    }
    const dir = await dirFor(segments.slice(0, -1));
    const existed = await dir.getFileHandle(name).then(
      () => true,
      () => false,
    );
    const file = await dir.getFileHandle(name, { create: true });
    let writable: WritableFileStream | undefined;
    try {
      writable = await file.createWritable();
      const result = await fill(writable);
      await writable.close();
      return result;
    } catch (error) {
      // The first error is the one to report.
      await writable?.abort().catch(() => undefined);
      if (!existed) await dir.removeEntry(name).catch(() => undefined);
      throw error;
    }
  }

  return {
    async makeDir(segments) {
      await dirFor(segments);
    },
    async writeFile(segments, data) {
      await writeInto(segments, (writable) => writable.write(data));
    },
    async streamFile(segments, content) {
      return writeInto(segments, async (writable) => {
        let bytes = 0;
        for await (const chunk of content) {
          await writable.write(chunk);
          bytes += chunk.length;
        }
        return bytes;
      });
    },
  };
}
