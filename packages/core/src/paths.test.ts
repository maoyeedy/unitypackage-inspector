import { describe, expect, test } from "bun:test";
import { isWindowsSafeName, looksLikeShortName, safeSegments } from "./paths.js";

describe("Windows file names", () => {
  test.each([
    ["What?.png", false],
    ["note:v2.txt", false],
    ["ProjectSettings::$INDEX_ALLOCATION", false],
    ["ProjectSettings.", false],
    ["tab\there", false],
    ["NUL", false],
    ["aux.cs", false],
    ["COM1", false],
    ["Console.cs", true],
    ["COM10", true],
    [".gitignore", true],
    ["Foo (1) [x] & y~.png", true],
  ])("%s can be stored under its own name: %p", (name, safe) => {
    expect(isWindowsSafeName(name)).toBe(safe);
  });

  test.each([
    ["PROJEC~1", true],
    ["PR1A2B~1", true],
    ["PROJEC~1.TXT", true],
    ["ProjectSettings~1", false],
    ["PROJEC~1.asset", false],
    ["Samples~", false],
  ])("%s has the form of an 8.3 alias: %p", (name, short) => {
    expect(looksLikeShortName(name)).toBe(short);
  });
});

test.each([
  ["Assets/ x.txt", ["Assets", " x.txt"]],
  ["Assets/Scripts /x.txt", ["Assets", "Scripts", "x.txt"]],
  ["Assets/ .. /x.txt", undefined],
])("%p keeps the leading spaces of a name and stays inside the target", (pathname, segments) => {
  expect(safeSegments(pathname)).toEqual(segments);
});
