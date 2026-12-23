import { safeSegments } from "./paths.js";
import type { UnityPackageIndexEntry } from "./types.js";

/**
 * What an extraction writes, shared by the CLI, the folder extract and the
 * zip download, so the three cannot disagree.
 */
export interface ExtractRules {
  /** Write ProjectSettings files. Default false: they replace the settings
   * of the project they land in, and Unity's own import asks separately. */
  includeProjectSettings?: boolean;
  /** Write .meta sidecar files. Default true. */
  writeMeta?: boolean;
}

/** True for ProjectSettings and everything in it. Case-insensitive, as the
 * file systems Unity projects usually live on are. */
export function isProjectSettingsPath(pathname: string): boolean {
  return safeSegments(pathname)?.[0]?.toLowerCase() === "projectsettings";
}

/**
 * True when the entry's .meta names a GUID Unity cannot use. Unity ignores a
 * file that sits beside such a .meta; without the .meta it imports the file
 * and assigns a GUID.
 */
export function hasInvalidMetaGuid(entry: UnityPackageIndexEntry): boolean {
  return /^guid:/m.test(entry.metaText ?? "") && entry.metaInfo?.guid === undefined;
}

export function skipsEntry(entry: UnityPackageIndexEntry, rules: ExtractRules = {}): boolean {
  return rules.includeProjectSettings !== true && isProjectSettingsPath(entry.pathname);
}

export function writesMeta(entry: UnityPackageIndexEntry, rules: ExtractRules = {}): boolean {
  return rules.writeMeta !== false && entry.meta !== undefined && !hasInvalidMetaGuid(entry);
}

export interface ExtractPlan {
  /** Every file the extraction writes, .meta files included, without repeats. */
  outputPaths: string[];
  /** Project settings files left out. */
  skippedProjectSettings: string[];
  /** Files written without their .meta, because its GUID is invalid. */
  skippedMetas: string[];
}

/** What an extraction with these rules would write, before writing it. */
export function planExtract(
  entries: readonly UnityPackageIndexEntry[],
  rules: ExtractRules = {},
): ExtractPlan {
  const outputPaths = new Set<string>();
  const plan: ExtractPlan = { outputPaths: [], skippedProjectSettings: [], skippedMetas: [] };
  for (const entry of entries) {
    const segments = safeSegments(entry.pathname);
    if (segments === undefined || segments.length === 0) {
      continue;
    }
    if (skipsEntry(entry, rules)) {
      if (!entry.isDirectory) {
        plan.skippedProjectSettings.push(entry.pathname);
      }
      continue;
    }
    const path = segments.join("/");
    if (!entry.isDirectory) {
      outputPaths.add(path);
    }
    if (writesMeta(entry, rules)) {
      outputPaths.add(`${path}.meta`);
    } else if (rules.writeMeta !== false && hasInvalidMetaGuid(entry)) {
      plan.skippedMetas.push(entry.pathname);
    }
  }
  plan.outputPaths = [...outputPaths];
  return plan;
}
