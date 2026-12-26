import { describe, expect, test } from "bun:test";
import { planExtract } from "./extract-rules.js";
import { buildUnityPackage, streamFromBytes } from "./testing.js";
import { scanUnityPackage } from "./unitypackage.js";

const byte = new Uint8Array([1]);

async function entriesOf(fixtures: Parameters<typeof buildUnityPackage>[0]) {
  const data = buildUnityPackage(fixtures);
  return (await scanUnityPackage({ open: () => streamFromBytes(data, 512) })).entries;
}

describe("planExtract", () => {
  test("project settings are left out unless asked for", async () => {
    const entries = await entriesOf([
      { pathname: "Assets/a.txt", asset: byte, omitMeta: true },
      { pathname: "ProjectSettings/TagManager.asset", asset: byte, omitMeta: true },
      { pathname: "./projectsettings/Lower.asset", asset: byte, omitMeta: true },
      { pathname: "Assets/ProjectSettings/mine.txt", asset: byte, omitMeta: true },
    ]);
    const plan = planExtract(entries);
    expect(plan.outputPaths.sort()).toEqual(["Assets/ProjectSettings/mine.txt", "Assets/a.txt"]);
    expect(plan.skippedProjectSettings.sort()).toEqual([
      "./projectsettings/Lower.asset",
      "ProjectSettings/TagManager.asset",
    ]);
    const all = planExtract(entries, { includeProjectSettings: true });
    expect(all.outputPaths).toHaveLength(4);
    expect(all.skippedProjectSettings).toEqual([]);
  });

  test.each([
    ["valid GUID", `guid: ${"a".repeat(32)}\n`, true],
    ["invalid GUID", "guid: NOT_A_GUID_0001\n", false],
    ["empty GUID", "guid:\n", false],
  ])("a .meta with a %s", async (_name, guidLine, written) => {
    const entries = await entriesOf([
      { pathname: "Assets/a.txt", asset: byte, meta: `fileFormatVersion: 2\n${guidLine}` },
    ]);
    const plan = planExtract(entries);
    expect(plan.outputPaths).toEqual(
      written ? ["Assets/a.txt", "Assets/a.txt.meta"] : ["Assets/a.txt"],
    );
    expect(plan.skippedMetas).toEqual(written ? [] : ["Assets/a.txt"]);
  });

  test("ProjectVersion.txt is never planned, because it would change the Editor version", async () => {
    const entries = await entriesOf([
      { pathname: "ProjectSettings/TagManager.asset", asset: byte, omitMeta: true },
      { pathname: "ProjectSettings/ProjectVersion.txt", asset: byte },
      { pathname: "projectsettings/projectversion.TXT", asset: byte },
    ]);
    const plan = planExtract(entries, { includeProjectSettings: true });
    expect(plan.outputPaths).toEqual(["ProjectSettings/TagManager.asset"]);
    expect(plan.skippedEditorVersion).toEqual([
      "ProjectSettings/ProjectVersion.txt",
      "projectsettings/projectversion.TXT",
    ]);
  });

  test.each(["ProjectSettings::$INDEX_ALLOCATION", "ProjectSettings.", "ProjectSettings. ."])(
    "%s counts as project settings, because Windows opens that folder",
    async (folder) => {
      const pathname = `${folder}/TagManager.asset`;
      const plan = planExtract(await entriesOf([{ pathname, asset: byte }]));
      expect(plan.outputPaths).toEqual([]);
      expect(plan.skippedProjectSettings).toEqual([pathname]);
    },
  );

  const inside = { asset: byte, omitMeta: true };
  test.each([
    [
      "the same path twice",
      [
        { pathname: "Assets/a.txt", ...inside },
        { pathname: "Assets/a.txt", ...inside },
      ],
      1,
      ["Assets/a.txt"],
      ["Assets/a.txt"],
    ],
    [
      "paths that differ in letter case",
      [
        { pathname: "Assets/Foo.cs", ...inside },
        { pathname: "Assets/foo.cs", ...inside },
      ],
      1,
      ["Assets/foo.cs"],
      ["Assets/Foo.cs"],
    ],
    [
      "paths that differ in Greek sigma case",
      [
        { pathname: "Assets/\u0391\u03a3", ...inside },
        { pathname: "Assets/\u03b1\u03c3", ...inside },
      ],
      1,
      ["Assets/\u03b1\u03c3"],
      ["Assets/\u0391\u03a3"],
    ],
    [
      "a final sigma, which NTFS keeps apart from sigma",
      [
        { pathname: "Assets/\u03b1\u03c2", ...inside },
        { pathname: "Assets/\u03b1\u03c3", ...inside },
      ],
      2,
      ["Assets/\u03b1\u03c2", "Assets/\u03b1\u03c3"],
      [],
    ],
    [
      "a path that only a leading space sets apart",
      [
        { pathname: "Assets/ x.txt", ...inside },
        { pathname: "Assets/x.txt", ...inside },
      ],
      2,
      ["Assets/ x.txt", "Assets/x.txt"],
      [],
    ],
    [
      "a file named like another file's .meta",
      [
        { pathname: "Assets/a.txt", asset: byte },
        { pathname: "Assets/a.txt.meta", ...inside },
      ],
      1,
      ["Assets/a.txt", "Assets/a.txt.meta"],
      ["Assets/a.txt.meta"],
    ],
  ])("one entry wins each output path: %s", async (_name, others, count, outputs, replaced) => {
    const plan = planExtract(await entriesOf(others));
    expect(plan.entries.size).toBe(count);
    expect(plan.outputPaths).toEqual(outputs);
    expect(plan.skippedReplaced).toEqual(replaced);
  });

  test("the last entry of a path wins with its own content and .meta", async () => {
    const entries = await entriesOf([
      { pathname: "Assets/a.txt", asset: byte },
      { pathname: "Assets/a.txt", asset: byte, meta: "guid: NOT_A_GUID\n" },
    ]);
    const plan = planExtract(entries);
    expect([...plan.entries]).toEqual([entries[1]!]);
    expect(plan.outputPaths).toEqual(["Assets/a.txt"]);
    expect(plan.skippedMetas).toEqual(["Assets/a.txt"]);
  });

  test("a file whose .meta was not kept is left out, unless no .meta is written", async () => {
    const data = buildUnityPackage([{ pathname: "Assets/a.txt", asset: byte }]);
    const { entries } = await scanUnityPackage(
      { open: () => streamFromBytes(data, 512) },
      { metaBytes: 10 },
    );
    const plan = planExtract(entries);
    expect(plan.outputPaths).toEqual([]);
    expect(plan.oversizedMetas).toEqual(["Assets/a.txt"]);
    expect(planExtract(entries, { writeMeta: false }).outputPaths).toEqual(["Assets/a.txt"]);
  });

  test("files outside the Unity project folders are written and listed", async () => {
    const entries = await entriesOf(
      [
        ".git/hooks/post-checkout",
        "README.md",
        "assets/a.txt",
        "Packages/manifest.json",
        "ProjectSettings/TagManager.asset",
      ].map((pathname) => ({ pathname, ...inside })),
    );
    const plan = planExtract(entries, { includeProjectSettings: true });
    expect(plan.outputPaths).toHaveLength(5);
    expect(plan.outsideProject).toEqual([".git/hooks/post-checkout", "README.md"]);
  });

  test.each([
    ["a folder entry", [{ pathname: "Assets/x/" }]],
    ["the parent of another file", [{ pathname: "Assets/X/y.txt", asset: byte }]],
    ["a folder on its .meta path", [{ pathname: "Assets/x.meta/y.txt", asset: byte }]],
  ])("a file that clashes with %s is left out and reported", async (_name, others) => {
    const entries = await entriesOf([{ pathname: "Assets/x", asset: byte }, ...others]);
    const plan = planExtract(entries);
    expect(plan.skippedUnstorable).toEqual(["Assets/x"]);
    expect(plan.outputPaths).not.toContain("Assets/x");
    expect(plan.entries.size).toBe(1);
  });
});
