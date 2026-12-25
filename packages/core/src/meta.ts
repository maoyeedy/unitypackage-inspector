import type { UnityMetaInfo } from "./types.js";

const GUID_PATTERN = /^[0-9a-fA-F]{32}$/;

export function isGuid(value: string): boolean {
  return GUID_PATTERN.test(value);
}

/**
 * Parse the small subset of .meta YAML this tool cares about:
 * fileFormatVersion, guid, folderAsset, and the importer section name.
 * Tolerant by design; never throws.
 */
export function parseMetaText(text: string): UnityMetaInfo {
  const info: UnityMetaInfo = {};
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0) {
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const versionMatch = /^fileFormatVersion:\s*(.*)$/.exec(trimmed);
    if (versionMatch) {
      const value = (versionMatch[1] ?? "").trim();
      if (value.length > 0) {
        info.fileFormatVersion = value;
      }
      continue;
    }
    const guidMatch = /^guid:\s*(.*)$/.exec(trimmed);
    if (guidMatch) {
      const value = (guidMatch[1] ?? "").trim().toLowerCase();
      if (isGuid(value)) {
        info.guid = value;
      }
      continue;
    }
    if (/^folderAsset:\s*yes$/i.test(trimmed)) {
      info.folderAsset = true;
      continue;
    }
    // Importer section: a bare "...Importer:" line at column zero. Other bare
    // keys, like "labels:", can come before it.
    if (info.importer === undefined && /^[A-Za-z_][A-Za-z0-9_]*Importer:$/.test(line)) {
      info.importer = line.slice(0, -1);
    }
  }
  return info;
}
