import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildUnityPackage } from "@upi/core/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { extractPackage, inspectFile, safeJoin } from "./index.js";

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

describe("extractPackage", () => {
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
    const pkg = await inspectFile(packagePath);
    const outDir = join(workDir, "out");
    const result = await extractPackage(pkg, outDir);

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
    const pkg = await inspectFile(packagePath);
    const outDir = join(workDir, "evil-out");
    const result = await extractPackage(pkg, outDir);
    expect(result.filesWritten).toBe(0);
    expect(result.skippedUnsafe).toEqual(["Assets/../../evil.txt"]);
  });

  test("--no-meta path writes only assets", async () => {
    const packagePath = join(workDir, "nometa.unitypackage");
    await writeFile(
      packagePath,
      buildUnityPackage([
        { pathname: "Assets/x.txt", guid: GUID_A, asset: new TextEncoder().encode("x") },
      ]),
    );
    const pkg = await inspectFile(packagePath);
    const outDir = join(workDir, "nometa-out");
    const result = await extractPackage(pkg, outDir, { writeMeta: false });
    expect(result.filesWritten).toBe(1);
    expect(result.metaFilesWritten).toBe(0);
    expect(await readFile(join(outDir, "Assets", "x.txt"), "utf8")).toBe("x");
  });
});
