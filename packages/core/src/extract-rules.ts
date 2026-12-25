import { safeSegments, windowsTargetName } from "./paths.js";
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

/** True for ProjectSettings and everything in it, under any name Windows
 * resolves to it. Case-insensitive, as the file systems Unity projects
 * usually live on are. */
export function isProjectSettingsPath(pathname: string): boolean {
  return windowsTargetName(safeSegments(pathname)?.[0] ?? "") === "projectsettings";
}

/** True for ProjectSettings/ProjectVersion.txt. Unity never imports it, because
 * it would change the Editor version of the project. */
function isEditorVersionPath(pathname: string): boolean {
  return (
    isProjectSettingsPath(pathname) &&
    windowsTargetName(safeSegments(pathname)?.slice(1).join("/") ?? "") === "projectversion.txt"
  );
}

/**
 * True when the entry's .meta names a GUID Unity cannot use. Unity ignores a
 * file that sits beside such a .meta; without the .meta it imports the file
 * and assigns a GUID.
 */
export function hasInvalidMetaGuid(entry: UnityPackageIndexEntry): boolean {
  return /^guid:/m.test(entry.metaText ?? "") && entry.metaInfo?.guid === undefined;
}

export function writesMeta(entry: UnityPackageIndexEntry, rules: ExtractRules = {}): boolean {
  return rules.writeMeta !== false && entry.meta !== undefined && !hasInvalidMetaGuid(entry);
}

/** What an extraction leaves out, by pathname. */
export interface ExtractOmissions {
  /** Paths that would escape the target, or that name nothing. */
  skippedUnsafe: string[];
  /** Paths the target cannot store under that name, and files whose path is
   * also a folder of the package. */
  skippedUnstorable: string[];
  /** Entries left out because a later entry of the package takes their path
   * (letter case ignored), as Unity writes only the last one. */
  skippedReplaced: string[];
  /** Project settings files (see includeProjectSettings). */
  skippedProjectSettings: string[];
  /** ProjectSettings/ProjectVersion.txt, left out whatever the rules say. */
  skippedEditorVersion: string[];
  /** Files written without their .meta, because its GUID is invalid. */
  skippedMetas: string[];
  /** Entries left out because their .meta is too large to read; without it
   * Unity would give them a new GUID. */
  oversizedMetas: string[];
  /** Not an omission: files written outside Assets, Packages and
   * ProjectSettings. */
  outsideProject: string[];
}

const PROJECT_FOLDERS = new Set(["assets", "packages", "projectsettings"]);

export interface ExtractPlan extends ExtractOmissions {
  /** The entries the extraction writes. */
  entries: Set<UnityPackageIndexEntry>;
  /** Every file the extraction writes, .meta files included, without repeats. */
  outputPaths: string[];
}

/**
 * What an extraction with these rules would write, before writing it.
 * `canStore` tells whether the target keeps a path under that exact name.
 */
export function planExtract(
  entries: readonly UnityPackageIndexEntry[],
  rules: ExtractRules = {},
  canStore: (segments: string[]) => boolean = () => true,
): ExtractPlan {
  const outputPaths = new Set<string>();
  const unsafe = new Set<string>();
  const unstorable = new Set<string>();
  const plan: ExtractPlan = {
    entries: new Set(),
    outputPaths: [],
    skippedUnsafe: [],
    skippedUnstorable: [],
    skippedReplaced: [],
    skippedProjectSettings: [],
    skippedEditorVersion: [],
    skippedMetas: [],
    oversizedMetas: [],
    outsideProject: [],
  };
  const candidates: { entry: UnityPackageIndexEntry; path: string }[] = [];
  // Lowercase paths of every folder the extraction creates.
  const folders = new Set<string>();
  for (const entry of entries) {
    const segments = safeSegments(entry.pathname);
    if (segments === undefined || segments.length === 0) {
      unsafe.add(entry.pathname);
      continue;
    }
    if (!canStore(segments)) {
      unstorable.add(entry.pathname);
      continue;
    }
    if (isEditorVersionPath(entry.pathname)) {
      plan.skippedEditorVersion.push(entry.pathname);
      continue;
    }
    if (rules.includeProjectSettings !== true && isProjectSettingsPath(entry.pathname)) {
      if (!entry.isDirectory) {
        plan.skippedProjectSettings.push(entry.pathname);
      }
      continue;
    }
    const path = segments.join("/");
    candidates.push({ entry, path });
    let folder = entry.isDirectory ? path : path.slice(0, Math.max(0, path.lastIndexOf("/")));
    while (folder.length > 0 && !folders.has(folder.toLowerCase())) {
      folders.add(folder.toLowerCase());
      folder = folder.slice(0, Math.max(0, folder.lastIndexOf("/")));
    }
  }
  // One entry per path: the last in the package, so that its content and .meta
  // go together.
  const winners = new Map<string, { entry: UnityPackageIndexEntry; path: string }>();
  for (const { entry, path } of candidates) {
    const withMeta = writesMeta(entry, rules);
    if (
      (!entry.isDirectory && folders.has(path.toLowerCase())) ||
      (withMeta && folders.has(`${path}.meta`.toLowerCase()))
    ) {
      unstorable.add(entry.pathname);
      continue;
    }
    const earlier = winners.get(path.toLowerCase());
    if (earlier !== undefined) {
      plan.skippedReplaced.push(earlier.entry.pathname);
    }
    winners.set(path.toLowerCase(), { entry, path });
  }
  // A file on the path of another entry's .meta gives way to the .meta.
  for (const [key, { entry }] of winners) {
    const clash = winners.get(`${key}.meta`);
    if (writesMeta(entry, rules) && clash !== undefined) {
      plan.skippedReplaced.push(clash.entry.pathname);
      winners.delete(`${key}.meta`);
    }
  }
  for (const { entry, path } of winners.values()) {
    if (rules.writeMeta !== false && entry.droppedMetaSize !== undefined) {
      plan.oversizedMetas.push(entry.pathname);
      continue;
    }
    plan.entries.add(entry);
    if (!entry.isDirectory) {
      outputPaths.add(path);
      if (!PROJECT_FOLDERS.has(windowsTargetName(path.split("/")[0] ?? ""))) {
        plan.outsideProject.push(entry.pathname);
      }
    }
    if (writesMeta(entry, rules)) {
      outputPaths.add(`${path}.meta`);
    } else if (rules.writeMeta !== false && hasInvalidMetaGuid(entry)) {
      plan.skippedMetas.push(entry.pathname);
    }
  }
  plan.outputPaths = [...outputPaths];
  plan.skippedUnsafe = [...unsafe];
  plan.skippedUnstorable = [...unstorable];
  return plan;
}
