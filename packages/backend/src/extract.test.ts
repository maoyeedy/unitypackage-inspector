import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildUnityPackage } from "@upi/core/testing";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runCli } from "./cli.js";
import { ExistingFilesError, extractFile, safeJoin } from "./index.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_EVIL = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

const ASSET_TEXT = "public class Runner {}\n";
const ASSET_META = `fileFormatVersion: 2\nguid: ${GUID_B}\nMonoImporter:\n  serializedVersion: 2\n`;

let workDir: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "upi-extract-"));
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
