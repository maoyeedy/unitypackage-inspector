import { describe, expect, test } from "bun:test";
import { formatBytes, plural } from "./format.js";

describe("formatBytes", () => {
  test("formats human-readable sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(4096)).toBe("4 KiB");
    expect(formatBytes(1500000)).toBe("1.4 MiB");
  });
});

describe("plural", () => {
  test("never renders the (s) parenthetical", () => {
    expect(plural(1, "package")).toBe("1 package");
    expect(plural(2, "package")).toBe("2 packages");
    expect(plural(0, "file")).toBe("0 files");
  });
});
