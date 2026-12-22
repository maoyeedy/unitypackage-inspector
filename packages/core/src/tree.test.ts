import { describe, expect, test } from "bun:test";
import { buildTree } from "./tree.js";
import type { UnityPackageEntry } from "./types.js";

function entry(pathname: string, isDirectory = false): UnityPackageEntry {
  return {
    guid: pathname.length.toString(16).padEnd(32, "0"),
    pathname,
    isDirectory,
    asset: new Uint8Array(0),
    size: 0,
  };
}

describe("buildTree", () => {
  test("nests by path segments", () => {
    const root = buildTree([
      entry("Assets/Scripts/Foo.cs"),
      entry("Assets/Scripts/Bar.cs"),
      entry("Assets/README.md"),
      entry("ProjectSettings/ProjectSettings.asset"),
    ]);
    const assets = root.children?.find((child) => child.name === "Assets");
    const scripts = assets?.children?.find((child) => child.name === "Scripts");
    expect(assets?.type).toBe("dir");
    expect(assets?.path).toBe("Assets");
    expect(scripts?.children).toHaveLength(2);
    expect(scripts?.children?.[0]?.name).toBe("Bar.cs");
    expect(scripts?.children?.[0]?.path).toBe("Assets/Scripts/Bar.cs");
  });

  test("sorts directories before files, naturally", () => {
    const root = buildTree([
      entry("Assets/zeta.txt"),
      entry("Assets/file10.txt"),
      entry("Assets/file2.txt"),
      entry("Assets/folder/inner.txt"),
    ]);
    const names = root.children?.[0]?.children?.map((child) => child.name);
    expect(names).toEqual(["folder", "file2.txt", "file10.txt", "zeta.txt"]);
  });

  test("attaches explicit directory entries", () => {
    const root = buildTree([entry("Assets/Plugins/", true), entry("Assets/Plugins/native.dll")]);
    const plugins = root.children?.[0]?.children?.[0];
    expect(plugins?.type).toBe("dir");
    expect(plugins?.entry?.isDirectory).toBe(true);
    expect(plugins?.children?.[0]?.name).toBe("native.dll");
  });

  test("keeps duplicate file names as siblings", () => {
    const root = buildTree([entry("Assets/a.txt"), entry("Assets/a.txt")]);
    expect(root.children?.[0]?.children).toHaveLength(2);
  });

  test("skips entries with empty paths", () => {
    const root = buildTree([entry("")]);
    expect(root.children).toHaveLength(0);
  });
});
