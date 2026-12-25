import { describe, expect, test } from "bun:test";
import { formatBytes, formatEntrySize, plural } from "./format.js";

describe("formatBytes", () => {
  test("formats human-readable sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(4096)).toBe("4.0 KB");
    expect(formatBytes(1500000)).toBe("1.4 MB");
  });
});

describe("plural", () => {
  test("never renders the (s) parenthetical", () => {
    expect(plural(1, "package")).toBe("1 package");
    expect(plural(2, "package")).toBe("2 packages");
    expect(plural(0, "file")).toBe("0 files");
  });
});

describe("formatEntrySize", () => {
  test("directories read a dash, files their size", () => {
    expect(formatEntrySize({ isDirectory: true, size: 0 })).toBe("-");
    expect(formatEntrySize({ isDirectory: false, size: 0 })).toBe("0 B");
    expect(formatEntrySize({ isDirectory: false, size: 2048 })).toBe("2.0 KB");
  });
});
