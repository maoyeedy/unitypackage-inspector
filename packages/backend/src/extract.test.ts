import * as fs from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { SMALL_MEMBER_LIMIT } from "@upi/core";
import {
  buildUnityPackage,
  encodeAscii,
  gzip,
  tarFromChunks,
  writeTarEntry,
} from "@upi/core/testing";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { runCli } from "./cli.js";
import { ExistingFilesError, extractFile, safeJoin, writeStreamed } from "./index.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_EVIL = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

const ASSET_TEXT = "public class Runner {}\n";
const ASSET_META = `fileFormatVersion: 2\nguid: ${GUID_B}\nMonoImporter:\n  serializedVersion: 2\n`;

let workDir: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "unpackage-extract-"));
});

afterAll(async () => {
  await import("node:fs/promises").then((fs) => fs.rm(workDir, { recursive: true, force: true }));
});

describe("safeJoin", () => {
  test("joins normal paths", () => {
    expect(safeJoin(workDir, "Assets/Scripts/x.cs")).toBe(
      join(workDir, "Assets", "Scripts", "x.cs"),
    );
  });
  test("rejects parent traversal", () => {
    expect(safeJoin(workDir, "Assets/../../evil.txt")).toBeUndefined();
    expect(safeJoin(workDir, "../outside.txt")).toBeUndefined();
  });
  test("accepts paths under a drive or file system root", () => {
    const top = parse(workDir).root;
    expect(safeJoin(top, "Assets/x.txt")).toBe(join(top, "Assets", "x.txt"));
  });
  test("tolerates single dots and empty segments", () => {
    expect(safeJoin(workDir, "./Assets//x.txt")).toBe(join(workDir, "Assets", "x.txt"));
  });
});

describe("extractFile", () => {
  test("writes assets, directories and .meta sidecars", async () => {
    const packagePath = join(workDir, "sample.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/", guid: GUID_A },
        { pathname: "Assets/Scripts/", guid: GUID_C },
        {
          pathname: "Assets/Scripts/Runner.cs",
          guid: GUID_B,
          asset: new TextEncoder().encode(ASSET_TEXT),
          meta: ASSET_META,
        },
      ]),
    );
    const outDir = join(workDir, "out");
    const result = await extractFile(packagePath, outDir);

    expect(result.filesWritten).toBe(1);
    expect(result.directoriesCreated).toBe(2);
    expect(result.metaFilesWritten).toBe(3);
    expect(result.skippedUnsafe).toEqual([]);

    expect(await readFile(join(outDir, "Assets", "Scripts", "Runner.cs"), "utf8")).toBe(ASSET_TEXT);
    expect(await readFile(join(outDir, "Assets", "Scripts", "Runner.cs.meta"), "utf8")).toBe(
      ASSET_META,
    );
    const folderMeta = await readFile(join(outDir, "Assets", "Scripts.meta"), "utf8");
    expect(folderMeta).toContain("folderAsset: yes");
  });

  test("skips paths that would escape the output directory", async () => {
    const packagePath = join(workDir, "evil.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        {
          pathname: "Assets/../../evil.txt",
          guid: GUID_EVIL,
          asset: new TextEncoder().encode("nope"),
        },
      ]),
    );
    const outDir = join(workDir, "evil-out");
    const result = await extractFile(packagePath, outDir);
    expect(result.filesWritten).toBe(0);
    expect(result.skippedUnsafe).toEqual(["Assets/../../evil.txt"]);
  });

  test("leaves out project settings and invalid metas, and never replaces files unasked", async () => {
    const packagePath = join(workDir, "risky.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/ok.txt", guid: GUID_A, asset: new Uint8Array([1]) },
        {
          pathname: "Assets/bad.txt",
          guid: GUID_B,
          asset: new Uint8Array([2]),
          meta: "guid: NOT_A_GUID\n",
        },
        { pathname: "ProjectSettings/TagManager.asset", guid: GUID_C, asset: new Uint8Array([3]) },
      ]),
    );
    const outDir = join(workDir, "risky-out");
    const first = await extractFile(packagePath, outDir);
    expect(first.skippedProjectSettings).toEqual(["ProjectSettings/TagManager.asset"]);
    expect(first.skippedMetas).toEqual(["Assets/bad.txt"]);
    expect(
      (await readdir(outDir, { recursive: true })).map((path) => path.replaceAll("\\", "/")).sort(),
    ).toEqual(["Assets", "Assets/bad.txt", "Assets/ok.txt", "Assets/ok.txt.meta"]);

    await writeFile(join(outDir, "Assets", "ok.txt"), "mine");
    await expect(extractFile(packagePath, outDir)).rejects.toBeInstanceOf(ExistingFilesError);
    expect(await readFile(join(outDir, "Assets", "ok.txt"), "utf8")).toBe("mine");

    const errors: string[] = [];
    const io = { stdout: () => {}, stderr: (line: string) => errors.push(line) };
    expect(await runCli(["extract", packagePath, "-o", outDir], io)).toBe(1);
    expect(errors).toContain("  Assets/ok.txt");
    expect(await readFile(join(outDir, "Assets", "ok.txt"), "utf8")).toBe("mine");
    expect(
      await runCli(["extract", packagePath, "-o", outDir, "--overwrite", "--project-settings"], io),
    ).toBe(0);
    expect(await readFile(join(outDir, "Assets", "ok.txt"), "utf8")).toBe("\u0001");
    expect([...(await readFile(join(outDir, "ProjectSettings", "TagManager.asset")))]).toEqual([3]);
  });

  // The aliases exist only on Windows; the 8.3 one only where the volume makes them.
  test
    .skipIf(process.platform !== "win32")
    .each([["PROJEC~1"], ["ProjectSettings::$INDEX_ALLOCATION"], ["ProjectSettings."]])(
    "%s does not get settings into ProjectSettings",
    async (alias) => {
      const outDir = await mkdtemp(join(workDir, "alias-"));
      const settings = join(outDir, "ProjectSettings");
      await mkdir(settings);
      await writeFile(join(settings, "TagManager.asset"), "mine");
      if (alias.includes("~") && !fs.existsSync(join(outDir, alias))) {
        return;
      }
      const packagePath = join(outDir, "alias.unitypackage");
      await writeFile(
        packagePath,
        buildUnityPackage([
          { pathname: `${alias}/TagManager.asset`, guid: GUID_A, asset: new Uint8Array([1]) },
          { pathname: `${alias}/New.asset`, guid: GUID_B, asset: new Uint8Array([1]) },
        ]),
      );
      const result = await extractFile(packagePath, outDir, { overwrite: true });
      expect(await readFile(join(settings, "TagManager.asset"), "utf8")).toBe("mine");
      expect(await readdir(settings)).toEqual(["TagManager.asset"]);
      expect(result.filesWritten).toBe(0);
      expect(result.skippedUnstorable).toEqual([`${alias}/TagManager.asset`, `${alias}/New.asset`]);
    },
  );

  test.skipIf(process.platform !== "win32")(
    "a name Windows forbids is skipped and reported, and the other files are written",
    async () => {
      const packagePath = join(workDir, "forbidden.unitypackage");
      await writeFile(
        packagePath,
        buildUnityPackage([
          { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array([1]), omitMeta: true },
          { pathname: "Assets/What?.png", guid: GUID_B, asset: new Uint8Array([2]) },
          {
            pathname: "Assets/foo~1.png",
            guid: GUID_C,
            asset: new Uint8Array([3]),
            omitMeta: true,
          },
        ]),
      );
      const outDir = join(workDir, "forbidden-out");
      const errors: string[] = [];
      const io = { stdout: () => {}, stderr: (line: string) => errors.push(line) };
      expect(await runCli(["extract", packagePath, "-o", outDir], io)).toBe(1);
      expect((await readdir(join(outDir, "Assets"))).sort()).toEqual(["a.txt", "foo~1.png"]);
      expect(errors.join("\n")).toContain("Assets/What?.png");
    },
  );

  test("a .meta over 1 MiB is written byte for byte, so the file keeps its GUID", async () => {
    const meta = `fileFormatVersion: 2\nguid: ${GUID_A}\n${"#".repeat(SMALL_MEMBER_LIMIT)}\n`;
    const packagePath = join(workDir, "bigmeta.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/Sheet.png", guid: GUID_A, asset: new Uint8Array([1]), meta },
      ]),
    );
    const outDir = join(workDir, "bigmeta-out");
    const result = await extractFile(packagePath, outDir);
    expect(result.oversizedMetas).toEqual([]);
    expect(await readFile(join(outDir, "Assets", "Sheet.png.meta"), "utf8")).toBe(meta);
  });

  // Only where the volume makes 8.3 aliases; elsewhere both names are stored.
  test.skipIf(process.platform !== "win32").each([
    ["a folder", "Assets/LongFolderName/a.txt", "Assets/LONGFO~1/a.txt"],
    ["a file", "Assets/LongFileName.txt", "Assets/LONGFI~1.TXT"],
  ])(
    "the 8.3 alias of %s from the same package does not replace it",
    async (_name, long, short) => {
      const dir = await mkdtemp(join(workDir, "short-"));
      const packagePath = join(dir, "short.unitypackage");
      await writeFile(
        packagePath,
        buildUnityPackage([
          { pathname: long, guid: GUID_A, asset: new Uint8Array([1]), omitMeta: true },
          { pathname: short, guid: GUID_B, asset: new Uint8Array([2]), omitMeta: true },
        ]),
      );
      const outDir = join(dir, "out");
      const result = await extractFile(packagePath, outDir);
      const stored = [...(await readFile(join(outDir, long)))];
      if (result.filesWritten === 2) {
        expect(stored).toEqual([1]);
        return;
      }
      expect(stored).toEqual([1]);
      expect(result.filesWritten).toBe(1);
      expect(result.skippedUnstorable).toEqual([short]);
    },
  );

  test("a container with repeated members counts each file once, as it is on disk", async () => {
    const chunks: Uint8Array[] = [];
    writeTarEntry(chunks, `${GUID_A}/pathname`, encodeAscii("Assets/a.txt"));
    for (const size of [10, 20]) {
      writeTarEntry(chunks, `${GUID_A}/asset`, new Uint8Array(size));
      writeTarEntry(chunks, `${GUID_A}/asset.meta`, encodeAscii(`guid: ${GUID_A}\n`));
    }
    const dir = await mkdtemp(join(workDir, "repeat-"));
    const packagePath = join(dir, "repeat.unitypackage");
    await writeFile(packagePath, gzip(tarFromChunks(chunks)));
    const result = await extractFile(packagePath, join(dir, "out"));
    expect(result).toMatchObject({ filesWritten: 1, bytesWritten: 20, metaFilesWritten: 1 });
  });

  // Windows needs a privilege to make file links.
  test("a link to nothing at the target is replaced, not written through", async () => {
    const dir = await mkdtemp(join(workDir, "link-"));
    const outside = join(dir, "outside.txt");
    const target = join(dir, "mine.txt");
    const linked = await symlink(outside, target, "file").then(
      () => true,
      () => false,
    );
    if (!linked) {
      return;
    }
    async function* one(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
    }
    await writeStreamed(target, one());
    expect(fs.existsSync(outside)).toBe(false);
    expect([...(await readFile(target))]).toEqual([1]);
  });

  test("a failed write of a new file leaves nothing behind", async () => {
    const dir = await mkdtemp(join(workDir, "new-"));
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
      throw new Error("boom");
    }
    await expect(writeStreamed(join(dir, "new.txt"), failing())).rejects.toThrow("boom");
    expect(await readdir(dir)).toEqual([]);
  });

  test("containers that differ only in hex case both keep their file", async () => {
    const packagePath = join(workDir, "hexcase.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/one.txt", guid: GUID_A, asset: new Uint8Array([1]) },
        { pathname: "Assets/two.txt", guid: GUID_A.toUpperCase(), asset: new Uint8Array([2]) },
      ]),
    );
    const outDir = join(workDir, "hexcase-out");
    await extractFile(packagePath, outDir);
    expect([...(await readFile(join(outDir, "Assets", "one.txt")))]).toEqual([1]);
    expect([...(await readFile(join(outDir, "Assets", "two.txt")))]).toEqual([2]);
  });

  test("a write that fails halfway leaves the old file as it was", async () => {
    const dir = await mkdtemp(join(workDir, "atomic-"));
    const target = join(dir, "mine.txt");
    await writeFile(target, "mine");
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
      throw new Error("boom");
    }
    await expect(writeStreamed(target, failing())).rejects.toThrow("boom");
    expect(await readFile(target, "utf8")).toBe("mine");
    expect(await readdir(dir)).toEqual(["mine.txt"]);
  });

  test("a write error that arrives between chunks rejects and leaves no file", async () => {
    const dir = await mkdtemp(join(workDir, "late-"));
    const create = fs.createWriteStream;
    let out: fs.WriteStream | undefined;
    const spy = spyOn(fs, "createWriteStream").mockImplementation((...args) => {
      out = create(...args);
      return out;
    });
    async function* chunks(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
      out?.destroy(new Error("disk full"));
      await new Promise((done) => setTimeout(done, 20));
      yield new Uint8Array([2]);
    }
    try {
      await expect(writeStreamed(join(dir, "a.bin"), chunks())).rejects.toThrow("disk full");
    } finally {
      spy.mockRestore();
    }
    expect(await readdir(dir)).toEqual([]);
  });

  test("a new file has its real name only once it is complete", async () => {
    const dir = await mkdtemp(join(workDir, "whole-"));
    const target = join(dir, "a.bin");
    const seen: boolean[] = [];
    async function* chunks(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1]);
      seen.push(fs.existsSync(target));
      yield new Uint8Array([2]);
    }
    await writeStreamed(target, chunks());
    expect(seen).toEqual([false]);
    expect([...(await readFile(target))]).toEqual([1, 2]);
  });

  test("a file that appears after planning is not replaced without overwrite", async () => {
    const dir = await mkdtemp(join(workDir, "appear-"));
    const packagePath = join(dir, "appear.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/a.txt", guid: GUID_A, asset: new Uint8Array([1]), omitMeta: true },
        { pathname: "Assets/b.txt", guid: GUID_B, asset: new Uint8Array([2]), omitMeta: true },
      ]),
    );
    const outDir = join(dir, "out");
    const late = join(outDir, "Assets", "b.txt");
    const create = fs.createWriteStream;
    const spy = spyOn(fs, "createWriteStream").mockImplementation((...args) => {
      if (!fs.existsSync(late)) {
        fs.writeFileSync(late, "theirs");
      }
      return create(...args);
    });
    try {
      await expect(extractFile(packagePath, outDir)).rejects.toMatchObject({
        name: "ExistingFilesError",
        paths: ["Assets/b.txt"],
      });
    } finally {
      spy.mockRestore();
    }
    expect(await readFile(late, "utf8")).toBe("theirs");
    expect((await readdir(join(outDir, "Assets"))).sort()).toEqual(["a.txt", "b.txt"]);
  });

  test("--no-meta path writes only assets", async () => {
    const packagePath = join(workDir, "nometa.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/x.txt", guid: GUID_A, asset: new TextEncoder().encode("x") },
      ]),
    );
    const outDir = join(workDir, "nometa-out");
    const result = await extractFile(packagePath, outDir, { writeMeta: false });
    expect(result.filesWritten).toBe(1);
    expect(result.metaFilesWritten).toBe(0);
    expect(await readFile(join(outDir, "Assets", "x.txt"), "utf8")).toBe("x");
  });

  test("writes asset bytes byte-exactly through the streaming pass", async () => {
    // Every byte value, repeated unevenly so the sizes are not block-aligned.
    const binary = new Uint8Array(200_003);
    for (let index = 0; index < binary.length; index += 1) {
      binary[index] = (index * 31 + 7) % 251;
    }
    const packagePath = join(workDir, "binary.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/", guid: GUID_A },
        { pathname: "Assets/Data/blob.bin", guid: GUID_B, asset: binary },
        {
          pathname: "Assets/Data/empty.bin",
          guid: GUID_C,
          asset: new Uint8Array(0),
        },
      ]),
    );
    const outDir = join(workDir, "binary-out");
    const result = await extractFile(packagePath, outDir);

    expect(result.filesWritten).toBe(2);
    expect(result.bytesWritten).toBe(binary.length);
    const written = new Uint8Array(await readFile(join(outDir, "Assets", "Data", "blob.bin")));
    expect(written.length).toBe(binary.length);
    expect(written).toEqual(binary);
    expect(new Uint8Array(await readFile(join(outDir, "Assets", "Data", "empty.bin"))).length).toBe(
      0,
    );
  });
});
