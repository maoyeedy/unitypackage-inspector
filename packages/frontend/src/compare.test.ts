import type { ByteSource, UnityPackageIndex } from "@upi/core";
import { scanUnityPackage } from "@upi/core";
import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import { compareIndexes, compareSummary } from "./compare.js";

const GUID_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GUID_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GUID_C = "cccccccccccccccccccccccccccccccc";
const GUID_D = "dddddddddddddddddddddddddddddddd";
const GUID_E = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

function sourceOf(data: Uint8Array): ByteSource {
  return {
    size: data.length,
    open: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(data);
          controller.close();
        },
      }),
  };
}

/** Assets/, keep.txt (kept), resize.txt (resized), gone.txt (removed). */
async function basePackage(): Promise<UnityPackageIndex> {
  const data = buildUnityPackage([
    { pathname: "Assets/", guid: GUID_A },
    { pathname: "Assets/keep.txt", guid: GUID_B, asset: new Uint8Array(10).fill(1) },
    { pathname: "Assets/resize.txt", guid: GUID_C, asset: new Uint8Array(20).fill(1) },
    { pathname: "Assets/gone.txt", guid: GUID_D, asset: new Uint8Array(30).fill(1) },
  ]);
  return scanUnityPackage(sourceOf(data));
}

/** Assets/ and keep.txt unchanged, resize.txt resized, new.txt added. */
async function otherPackage(): Promise<UnityPackageIndex> {
  const data = buildUnityPackage([
    { pathname: "Assets/", guid: GUID_A },
    { pathname: "Assets/keep.txt", guid: GUID_B, asset: new Uint8Array(10).fill(1) },
    { pathname: "Assets/resize.txt", guid: GUID_C, asset: new Uint8Array(25).fill(1) },
    { pathname: "Assets/new.txt", guid: GUID_E, asset: new Uint8Array(40).fill(1) },
  ]);
  return scanUnityPackage(sourceOf(data));
}

describe("compareIndexes", () => {
  test("classifies added, removed, changed and unchanged", async () => {
    const result = compareIndexes(await basePackage(), await otherPackage());
    expect(result.counts).toEqual({ added: 1, removed: 1, changed: 1, unchanged: 2 });
    expect(result.rows.map((row) => [row.status, row.pathname])).toEqual([
      ["added", "Assets/new.txt"],
      ["removed", "Assets/gone.txt"],
      ["changed", "Assets/resize.txt"],
    ]);
    const changed = result.rows[2];
    expect(changed?.baseIndex).toBe(2);
    expect(changed?.otherIndex).toBe(2);
  });

  test("the same size with different meta text counts as changed", async () => {
    const base = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          { pathname: "Assets/x.txt", guid: GUID_A, asset: new Uint8Array(10).fill(1) },
        ]),
      ),
    );
    const other = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          {
            pathname: "Assets/x.txt",
            guid: GUID_A,
            asset: new Uint8Array(10).fill(1),
            meta: `fileFormatVersion: 2\nguid: ${GUID_A}\nNativeFormatImporter:\n  userData: edited\n`,
          },
        ]),
      ),
    );
    const result = compareIndexes(base, other);
    expect(result.counts).toEqual({ added: 0, removed: 0, changed: 1, unchanged: 0 });
    expect(result.rows[0]?.status).toBe("changed");
  });

  test("the same size and absent metas still differ on guid", async () => {
    const base = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          {
            pathname: "Assets/x.txt",
            guid: GUID_A,
            asset: new Uint8Array(10).fill(1),
            omitMeta: true,
          },
        ]),
      ),
    );
    const other = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          {
            pathname: "Assets/x.txt",
            guid: GUID_B,
            asset: new Uint8Array(10).fill(1),
            omitMeta: true,
          },
        ]),
      ),
    );
    const result = compareIndexes(base, other);
    expect(result.counts.changed).toBe(1);
  });

  test("identical packages report no differences", async () => {
    const pkg = await basePackage();
    const again = await basePackage();
    const result = compareIndexes(pkg, again);
    expect(result.rows).toEqual([]);
    expect(result.counts).toEqual({ added: 0, removed: 0, changed: 0, unchanged: 4 });
  });

  test("a same-size content change counts as changed", async () => {
    const [base, other] = await Promise.all(
      ["int hp = 100;", "int hp = 999;"].map((code) =>
        scanUnityPackage(
          sourceOf(
            buildUnityPackage([
              { pathname: "Assets/Cfg.cs", guid: GUID_A, asset: new TextEncoder().encode(code) },
            ]),
          ),
        ),
      ),
    );
    if (base === undefined || other === undefined) {
      throw new Error("no index");
    }
    const { counts } = compareIndexes(base, other);
    expect(counts).toEqual({ added: 0, removed: 0, changed: 1, unchanged: 0 });
    expect(compareSummary("a", "b", counts)).not.toContain("not compared");
  });

  test("a repeated pathname diffs by its last entry", async () => {
    const base = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          { pathname: "Assets/dup.txt", guid: GUID_A, asset: new Uint8Array(10).fill(1) },
          { pathname: "Assets/dup.txt", guid: GUID_B, asset: new Uint8Array(20).fill(1) },
        ]),
      ),
    );
    const other = await scanUnityPackage(
      sourceOf(
        buildUnityPackage([
          { pathname: "Assets/dup.txt", guid: GUID_B, asset: new Uint8Array(20).fill(1) },
        ]),
      ),
    );
    const result = compareIndexes(base, other);
    expect(result.rows).toEqual([]);
    expect(result.counts.unchanged).toBe(1);
  });
});
