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
});
