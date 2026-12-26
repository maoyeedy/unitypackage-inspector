import { describe, expect, test } from "bun:test";
import { isGuid, parseMetaText } from "./meta.js";

describe("parseMetaText", () => {
  test("parses a typical script meta", () => {
    const text = [
      "fileFormatVersion: 2",
      "guid: 0123456789abcdef0123456789abcdef",
      "MonoImporter:",
      "  externalObjects: {}",
      "  serializedVersion: 2",
    ].join("\n");
    const info = parseMetaText(text);
    expect(info.fileFormatVersion).toBe("2");
    expect(info.guid).toBe("0123456789abcdef0123456789abcdef");
    expect(info.importer).toBe("MonoImporter");
    expect(info.folderAsset).toBeUndefined();
  });

  test("parses a folder meta", () => {
    const text = [
      "fileFormatVersion: 2",
      "guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "folderAsset: yes",
      "DefaultImporter:",
      "  userData: ",
    ].join("\n");
    const info = parseMetaText(text);
    expect(info.folderAsset).toBe(true);
    expect(info.importer).toBe("DefaultImporter");
  });

  test("tolerates malformed content", () => {
    const info = parseMetaText("this is not\nyaml at all: {");
    expect(info.guid).toBeUndefined();
    expect(info.importer).toBeUndefined();
  });

  test("ignores an invalid guid without failing", () => {
    const info = parseMetaText("guid: not-a-guid\nDefaultImporter:");
    expect(info.guid).toBeUndefined();
    expect(info.importer).toBe("DefaultImporter");
  });

  test("picks the first importer section only", () => {
    const info = parseMetaText("fileFormatVersion: 2\nModelImporter:\n  userData: \n");
    expect(info.importer).toBe("ModelImporter");
  });

  test("does not treat indented keys as importers", () => {
    const info = parseMetaText("fileFormatVersion: 2\nNativeFormatImporter:\n  userData: \n");
    expect(info.importer).toBe("NativeFormatImporter");
  });

  test("labels are not the importer", () => {
    const info = parseMetaText(
      "fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\nlabels:\n- Art\nDefaultImporter:\n  userData: \n",
    );
    expect(info.importer).toBe("DefaultImporter");
  });

  test("handles CRLF line endings", () => {
    const info = parseMetaText(
      "fileFormatVersion: 2\r\nguid: 0123456789abcdef0123456789abcdef\r\nPluginImporter:\r\n  userData: \r\n",
    );
    expect(info.guid).toBe("0123456789abcdef0123456789abcdef");
    expect(info.importer).toBe("PluginImporter");
  });
});

describe("isGuid", () => {
  test("accepts 32-char hex", () => {
    expect(isGuid("0123456789abcdefABCDEF0123456789")).toBe(true);
  });
  test("rejects anything else", () => {
    expect(isGuid("")).toBe(false);
    expect(isGuid("abc")).toBe(false);
    expect(isGuid("0123456789abcdef0123456789abcdeg")).toBe(false);
    expect(isGuid(".icon.png")).toBe(false);
  });
});
