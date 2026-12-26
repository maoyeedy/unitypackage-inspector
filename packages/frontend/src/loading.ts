/**
 * Reading one package file: bytes counted, cancelable, and a failure sorted
 * into the screen it gets. No DOM, no Svelte.
 */
import type { ByteSource, UnityPackageIndex } from "@upi/core";
import {
  NotAUnityPackageError,
  NotGzipError,
  PackageTooLargeError,
  CorruptArchiveError,
  scanUnityPackage,
} from "@upi/core";

/** What a load needs of a File. */
export interface PackageFile {
  size: number;
  stream(): ReadableStream<Uint8Array>;
}

export type FailureKind = "damaged" | "notunity" | "toobig" | "unreadable";

export interface LoadFailure {
  kind: FailureKind;
  message: string;
}

export type LoadOutcome =
  | { status: "ready"; pkg: UnityPackageIndex; source: ByteSource }
  | { status: "failed"; failure: LoadFailure }
  | { status: "canceled" };

export interface LoadOptions {
  signal: AbortSignal;
  /** The furthest byte read so far; a second pass over the file never goes back. */
  onRead?: (bytes: number) => void;
}

/** The parser reports a canceled stream as a damaged archive, so this reads the error only. */
export function describeFailure(error: unknown): LoadFailure {
  const text = error instanceof Error ? error.message : String(error);
  // The page prints MB; core's size message says MiB.
  const message = text.replace(/\bMiB\b/g, "MB");
  if (error instanceof PackageTooLargeError) return { kind: "toobig", message };
  if (error instanceof NotGzipError || error instanceof NotAUnityPackageError) {
    return { kind: "notunity", message };
  }
  if (error instanceof CorruptArchiveError) return { kind: "damaged", message };
  return { kind: "unreadable", message };
}

/** The file's stream, counted, and cut off as soon as the signal aborts. */
function watched(
  file: PackageFile,
  signal: AbortSignal,
  onRead: (bytes: number) => void,
): ReadableStream<Uint8Array> {
  signal.throwIfAborted();
  const reader = file.stream().getReader();
  let read = 0;
  const stop = (): void => void reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  const release = (): void => signal.removeEventListener("abort", stop);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const result = await reader.read();
      signal.throwIfAborted();
      if (result.done) {
        release();
        controller.close();
        return;
      }
      read += result.value.length;
      onRead(read);
      controller.enqueue(result.value);
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });
}

export async function loadPackage(
  file: PackageFile,
  { signal, onRead }: LoadOptions,
  scan: typeof scanUnityPackage = scanUnityPackage,
): Promise<LoadOutcome> {
  if (signal.aborted) return { status: "canceled" };
  let loading = true;
  let furthest = 0;
  const count = (bytes: number): void => {
    if (bytes <= furthest) return;
    furthest = bytes;
    onRead?.(bytes);
  };
  // The one source for the package's whole life: assets are read through it
  // later, and core keys what it learned about the file on this object.
  const source: ByteSource = {
    size: file.size,
    open: () => (loading ? watched(file, signal, count) : file.stream()),
  };
  try {
    const pkg = await scan(source);
    if (signal.aborted) return { status: "canceled" };
    return { status: "ready", pkg, source };
  } catch (error) {
    if (signal.aborted) return { status: "canceled" };
    return { status: "failed", failure: describeFailure(error) };
  } finally {
    loading = false;
  }
}

/** Runs at most `limit` tasks at a time, in the order they were given. */
export function taskQueue(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await task();
    } finally {
      // A waiting task takes over the slot.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
