import type { ByteSource, UnityPackageIndex } from "@upi/core";
import { planExtract, safeSegments, scanUnityPackage } from "@upi/core";
import { buildUnityPackage, streamFromBytes } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import {
  existingPaths,
  type DirectoryHandle,
  type ExtractProgressEvent,
  type ExtractTarget,
  extractPackageTo,
  type FileHandle,
  fsAccessTarget,
  countWrites,
  type WritableFileStream,
} from "./extract.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_D = "dddddddddddddddddddddddddddddddd";
const GUID_E = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Chunked source: every write boundary gets exercised. */
function sourceOf(data: Uint8Array, chunkSize = 1): ByteSource {
  return { size: data.length, open: () => streamFromBytes(data, chunkSize) };
}

const runnerCs = new Uint8Array(48).fill(1);
const nativeDll = new Uint8Array(8192).fill(2);
const packageJson = new Uint8Array(17).fill(3);

const runnerMeta = `fileFormatVersion: 2\nguid: ${GUID_C}\nMonoImporter:\n  serializedVersion: 2\n`;

/** Two directories, three files; package.json carries no meta. */
async function samplePackage(
  chunkSize = 1,
): Promise<{ pkg: UnityPackageIndex; source: ByteSource }> {
  const data = buildUnityPackage([
    { pathname: "Assets/", guid: GUID_A },
    { pathname: "Assets/Scripts/", guid: GUID_B },
    { pathname: "Assets/Scripts/Runner.cs", guid: GUID_C, asset: runnerCs, meta: runnerMeta },
    { pathname: "Assets/Plugins/native.dll", guid: GUID_D, asset: nativeDll },
    { pathname: "Assets/package.json", guid: GUID_E, asset: packageJson, omitMeta: true },
  ]);
  return {
    pkg: await scanUnityPackage(sourceOf(data, chunkSize)),
    source: sourceOf(data, chunkSize),
  };
}

function memoryTarget(): {
  target: ExtractTarget;
  files: Map<string, Uint8Array>;
  dirs: Set<string>;
} {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  const target: ExtractTarget = {
    async makeDir(segments) {
      dirs.add(segments.join("/"));
    },
    async writeFile(segments, data) {
      files.set(segments.join("/"), data);
    },
    async streamFile(segments, content) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of content) {
        chunks.push(chunk);
      }
      const all = concat(chunks);
      files.set(segments.join("/"), all);
      return all.length;
    },
  };
  return { target, files, dirs };
}

/* In-memory File System Access fakes implementing exactly the surface
 * fsAccessTarget consumes. */
class FakeWritable implements WritableFileStream {
  readonly chunks: Uint8Array[] = [];
  closed = false;
  aborted = false;
  async write(chunk: Uint8Array): Promise<void> {
    this.chunks.push(chunk);
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  async abort(): Promise<void> {
    this.aborted = true;
  }
}

class FakeFile implements FileHandle {
  readonly writables: FakeWritable[] = [];
  /** Makes every write to this file fail, as a full disk would. */
  full = false;
  async createWritable(): Promise<WritableFileStream> {
    const writable = new FakeWritable();
    if (this.full) writable.write = () => Promise.reject(new Error("disk full"));
    this.writables.push(writable);
    return writable;
  }
}

class FakeDirectory implements DirectoryHandle {
  readonly dirs = new Map<string, FakeDirectory>();
  readonly files = new Map<string, FakeFile>();
  readonly removed = new Map<string, FakeFile>();
  async removeEntry(name: string): Promise<void> {
    const file = this.files.get(name);
    if (file !== undefined) this.removed.set(name, file);
    this.files.delete(name);
  }
  /** The files on this disk, at any depth. */
  count(): number {
    return [...this.dirs.values()].reduce((sum, dir) => sum + dir.count(), this.files.size);
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle> {
    let dir = this.dirs.get(name);
    if (dir === undefined) {
      if (options?.create !== true) {
        throw new DOMException(`no such directory: ${name}`, "NotFoundError");
      }
      dir = new FakeDirectory();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle> {
    let file = this.files.get(name);
    if (file === undefined) {
      if (options?.create !== true) {
        throw new DOMException(`no such file: ${name}`, "NotFoundError");
      }
      file = new FakeFile();
      this.files.set(name, file);
    }
    return file;
  }
}

describe("safeSegments", () => {
  test("splits normal paths and drops redundant separators", () => {
    expect(safeSegments("Assets/Scripts/Runner.cs")).toEqual(["Assets", "Scripts", "Runner.cs"]);
    expect(safeSegments("Assets //x.txt ")).toEqual(["Assets", "x.txt"]);
  });

  test("rejects parent escapes", () => {
    expect(safeSegments("Assets/../evil.txt")).toBeUndefined();
    expect(safeSegments("../Assets")).toBeUndefined();
  });

  test("rejects empty and current-only paths", () => {
    expect(safeSegments("")).toEqual([]);
    expect(safeSegments(".")).toEqual([]);
  });
});

describe("extractPackageTo", () => {
  test("writes files, folders, sidecars and counts, chunk-wise", async () => {
    const { pkg, source } = await samplePackage();
    const { target, files, dirs } = memoryTarget();
    const progress = await extractPackageTo(pkg, source, target);

    expect(progress).toEqual({
      filesWritten: 3,
      directoriesCreated: 2,
      metaFilesWritten: 4,
      bytesWritten: 48 + 8192 + 17,
      skippedUnsafe: [],
      skippedUnstorable: [],
      skippedReplaced: [],
      skippedProjectSettings: [],
      skippedEditorVersion: [],
      skippedMetas: [],
      oversizedMetas: [],
      outsideProject: [],
    });
    expect(dirs).toEqual(new Set(["Assets", "Assets/Scripts", "Assets/Plugins"]));
    expect(Array.from(files.keys()).sort()).toEqual([
      "Assets.meta",
      "Assets/Plugins/native.dll",
      "Assets/Plugins/native.dll.meta",
      "Assets/Scripts.meta",
      "Assets/Scripts/Runner.cs",
      "Assets/Scripts/Runner.cs.meta",
      "Assets/package.json",
    ]);
    expect(Array.from(files.get("Assets/Scripts/Runner.cs") ?? [])).toEqual(Array.from(runnerCs));
    expect(Array.from(files.get("Assets/Plugins/native.dll") ?? [])).toEqual(Array.from(nativeDll));
    const meta = files.get("Assets/Scripts/Runner.cs.meta");
    expect(new TextDecoder().decode(meta ?? new Uint8Array(0))).toBe(runnerMeta);
    expect(files.has("Assets/package.json.meta")).toBe(false);
  });

  test("skips pathnames that escape the target root", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/ok.txt", guid: GUID_A, asset: new Uint8Array(4).fill(1) },
      { pathname: "Assets/../evil.txt", guid: GUID_B, asset: new Uint8Array(4).fill(2) },
    ]);
    const source = sourceOf(data);
    const pkg = await scanUnityPackage(source);
    const { target, files } = memoryTarget();
    const progress = await extractPackageTo(pkg, source, target);
    expect(progress.skippedUnsafe).toEqual(["Assets/../evil.txt"]);
    expect(progress.filesWritten).toBe(1);
    expect(files.has("evil.txt")).toBe(false);
  });

  test("a stopped extraction counts the files that are on disk, sidecars included", async () => {
    const { pkg, source } = await samplePackage(1024);
    for (const stop of ["canceled mid-stream", "a write fails"]) {
      const root = new FakeDirectory();
      if (stop === "a write fails") {
        const assets = await root.getDirectoryHandle("Assets", { create: true });
        const plugins = (await assets.getDirectoryHandle("Plugins", {
          create: true,
        })) as FakeDirectory;
        const full = new FakeFile();
        full.full = true;
        // Listed only once the write asks for it, like a file that did not exist.
        plugins.getFileHandle = async (name, options) => {
          if (options?.create !== true) throw new DOMException("no such file", "NotFoundError");
          plugins.files.set(name, full);
          return full;
        };
      }
      const controller = new AbortController();
      const counted = countWrites(fsAccessTarget(root));
      const stopped = extractPackageTo(pkg, source, counted.target, {
        signal: controller.signal,
        onProgress() {
          if (stop === "canceled mid-stream") controller.abort();
        },
      });
      await expect(stopped).rejects.toThrow();
      expect([stop, counted.written()]).toEqual([stop, root.count()]);
      expect([stop, root.count() > 0]).toEqual([stop, true]);
    }
  });

  test("names the browser refuses are skipped and reported, not left to stop the extraction", async () => {
    const refused = ["Assets/What?.png", "PROJEC~1/TagManager.asset", "Assets/Manual.url"];
    const data = buildUnityPackage(
      ["Assets/a.txt", ...refused, "Assets/z.txt"].map((pathname) => ({
        pathname,
        asset: new Uint8Array([1]),
        omitMeta: true,
      })),
    );
    const source = sourceOf(data);
    const { target, files } = memoryTarget();
    const progress = await extractPackageTo(await scanUnityPackage(source), source, target);
    expect([...files.keys()]).toEqual(["Assets/a.txt", "Assets/z.txt"]);
    expect(progress.skippedUnstorable).toEqual(refused);
  });

  test("a repeated guid writes each member to the last entry's pathname", async () => {
    const data = buildUnityPackage([
      { pathname: "Assets/first.txt", guid: GUID_A, asset: new Uint8Array(10).fill(1) },
      { pathname: "Assets/last.txt", guid: GUID_A, asset: new Uint8Array(20).fill(2) },
    ]);
    const source = sourceOf(data);
    const pkg = await scanUnityPackage(source);
    const { target, files } = memoryTarget();
    const progress = await extractPackageTo(pkg, source, target);
    expect(progress.filesWritten).toBe(1);
    expect(progress.bytesWritten).toBe(20);
    expect(progress.metaFilesWritten).toBe(1);
    expect(files.has("Assets/first.txt")).toBe(false);
    expect((files.get("Assets/last.txt") ?? new Uint8Array(0)).length).toBe(20);
  });

  test("reports per-file progress in order with cumulative counts", async () => {
    const { pkg, source } = await samplePackage(1024);
    const { target } = memoryTarget();
    const events: ExtractProgressEvent[] = [];
    const progress = await extractPackageTo(pkg, source, target, {
      onProgress: (event) => events.push(event),
    });

    expect(events).toHaveLength(3);
    expect(events.map((e) => e.filesWritten)).toEqual([1, 2, 3]);
    expect(events.every((e) => e.totalFiles === 3)).toBe(true);
    expect(events.every((e) => e.totalBytes === 48 + 8192 + 17)).toBe(true);
    expect(events[2]?.bytesWritten).toBe(progress.bytesWritten);
    expect(events.map((e) => e.currentPath).sort()).toEqual([
      "Assets/Plugins/native.dll",
      "Assets/Scripts/Runner.cs",
      "Assets/package.json",
    ]);
  });

  test("pre-aborted signal writes nothing and throws AbortError", async () => {
    const { pkg, source } = await samplePackage();
    const { target, files, dirs } = memoryTarget();
    const controller = new AbortController();
    controller.abort();

    await expect(
      extractPackageTo(pkg, source, target, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(files.size).toBe(0);
    expect(dirs.size).toBe(0);
  });

  test("aborting mid-stream stops remaining files and aborts the active writable", async () => {
    const { pkg, source } = await samplePackage(1024);
    const root = new FakeDirectory();
    const controller = new AbortController();
    const events: ExtractProgressEvent[] = [];

    await expect(
      extractPackageTo(pkg, source, fsAccessTarget(root), {
        signal: controller.signal,
        onProgress(event) {
          events.push(event);
          if (event.filesWritten === 1) {
            controller.abort();
          }
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(events).toHaveLength(1);
    const runnerWritable = root.dirs.get("Assets")?.dirs.get("Scripts")?.files.get("Runner.cs")
      ?.writables[0];
    const nativeWritable = root.dirs.get("Assets")?.dirs.get("Plugins")?.files.get("native.dll")
      ?.writables[0];
    const jsonWritable = root.dirs.get("Assets")?.files.get("package.json")?.writables[0];
    const closedCount = [runnerWritable, nativeWritable, jsonWritable].filter(
      (w) => w?.closed === true,
    ).length;
    expect(closedCount).toBe(1);
  });
});

const riskyPackage = buildUnityPackage([
  { pathname: "Assets/ok.txt", guid: GUID_A, asset: new Uint8Array([1]) },
  {
    pathname: "Assets/bad.txt",
    guid: GUID_B,
    asset: new Uint8Array([2]),
    meta: "guid: NOT_A_GUID\n",
  },
  { pathname: "ProjectSettings/TagManager.asset", guid: GUID_C, asset: new Uint8Array([3]) },
]);

describe("extracting into a project", () => {
  test.each([
    [false, ["Assets/bad.txt", "Assets/ok.txt", "Assets/ok.txt.meta"]],
    [
      true,
      [
        "Assets/bad.txt",
        "Assets/ok.txt",
        "Assets/ok.txt.meta",
        "ProjectSettings/TagManager.asset",
        "ProjectSettings/TagManager.asset.meta",
      ],
    ],
  ])("includeProjectSettings %p writes exactly the planned files", async (include, expected) => {
    const source = sourceOf(riskyPackage);
    const pkg = await scanUnityPackage(source);
    const { target, files } = memoryTarget();
    const events: ExtractProgressEvent[] = [];
    await extractPackageTo(pkg, source, target, {
      includeProjectSettings: include,
      onProgress: (event) => events.push(event),
    });
    expect([...files.keys()].sort()).toEqual(expected);
    const last = events[events.length - 1];
    expect(last?.filesWritten).toBe(last?.totalFiles);
    expect(last?.bytesWritten).toBe(last?.totalBytes);
  });

  test("existingPaths finds what a second extraction would replace, and creates nothing", async () => {
    const source = sourceOf(riskyPackage);
    const pkg = await scanUnityPackage(source);
    const paths = planExtract(pkg.entries).outputPaths;
    const root = new FakeDirectory();
    expect(await existingPaths(root, paths)).toEqual([]);
    expect(root.dirs.size).toBe(0);
    await extractPackageTo(pkg, source, fsAccessTarget(root));
    expect((await existingPaths(root, paths)).sort()).toEqual([...paths].sort());
  });
});

describe("fsAccessTarget", () => {
  test("extracts through directory and file handles", async () => {
    const { pkg, source } = await samplePackage();
    const root = new FakeDirectory();
    const progress = await extractPackageTo(pkg, source, fsAccessTarget(root));

    expect(progress.filesWritten).toBe(3);
    const scripts = root.dirs.get("Assets")?.dirs.get("Scripts");
    expect(scripts).toBeDefined();
    const runner = scripts?.files.get("Runner.cs");
    const writable = runner?.writables[0];
    expect(writable?.closed).toBe(true);
    expect(writable?.aborted).toBe(false);
    expect(Array.from(concat(writable?.chunks ?? []).slice(0, 48))).toEqual(Array.from(runnerCs));
    expect(scripts?.files.has("Runner.cs.meta")).toBe(true);
    expect(root.files.has("Assets.meta")).toBe(true);
  });

  test("a failing asset stream aborts the partial file", async () => {
    const root = new FakeDirectory();
    const target = fsAccessTarget(root);
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
      throw new Error("boom");
    }
    await expect(target.streamFile(["Assets", "x.bin"], failing())).rejects.toThrow("boom");
    const assets = root.dirs.get("Assets");
    // The file was new, so none is left.
    expect(assets?.files.has("x.bin")).toBe(false);
    const file = assets?.removed.get("x.bin");
    const writable = file?.writables[0];
    expect(writable?.aborted).toBe(true);
    expect(writable?.closed).toBe(false);
  });
});
