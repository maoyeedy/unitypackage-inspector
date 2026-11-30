import { NotAUnityPackageError } from "./errors.js";
import { gunzip } from "./gunzip.js";
import { isGuid, parseMetaText } from "./meta.js";
import type { TarEntry } from "./tar.js";
import { readTar } from "./tar.js";
import { decodeUtf8 } from "./text.js";
import { buildTree } from "./tree.js";
import type { UnityPackage, UnityPackageEntry, UnityPackageStats } from "./types.js";

const ROOT_ICON_FILES = new Set([".icon.png", ".icon.jpg"]);
const MANIFEST_CONTAINER = "packagemanagermanifest";

interface RawGroup {
  order: number;
  pathname?: string;
  asset?: Uint8Array;
  meta?: Uint8Array;
  preview?: Uint8Array;
}

/**
 * Decode a pathname payload: real packages have been seen with trailing
 * newlines, NUL bytes and stray extra lines; keep the first clean line.
 */
function decodePathname(data: Uint8Array): string {
  const text = decodeUtf8(data).replace(/\0+$/, "");
  return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

/**
 * Parse a .unitypackage: gunzip the input, read the tar inside, and group the
 * GUID containers into entries. Fully async (decompression is streaming
 * under the hood) and isomorphic.
 */
export async function parseUnityPackage(data: Uint8Array): Promise<UnityPackage> {
  const tarBytes = await gunzip(data);
  return parseUnityPackageFromTar(readTar(tarBytes), data.length, tarBytes.length);
}

/**
 * Build the package model from an already-read tar. Exported for tests and
 * for callers that keep their own decompressed copies.
 */
export function parseUnityPackageFromTar(
  tar: TarEntry[],
  inputBytes: number,
  decompressedBytes: number,
): UnityPackage {
  const groups = new Map<string, RawGroup>();
  let icon: Uint8Array | undefined;
  let packageManagerManifest: Uint8Array | undefined;
  let order = 0;
  let skippedTarEntries = 0;
  let nonStandardGuids = 0;

  for (const entry of tar) {
    if (entry.typeflag !== "0" && entry.typeflag !== "5") {
      skippedTarEntries += 1;
      continue;
    }
    const slash = entry.name.indexOf("/");
    if (slash === -1) {
      if (entry.typeflag === "0" && ROOT_ICON_FILES.has(entry.name)) {
        icon = entry.data;
        continue;
      }
      skippedTarEntries += 1;
      continue;
    }
    const container = entry.name.slice(0, slash);
    const rest = entry.name.slice(slash + 1);
    if (container.length === 0) {
      skippedTarEntries += 1;
      continue;
    }
    if (rest.length === 0) {
      // The GUID container directory header itself.
      continue;
    }
    if (container.toLowerCase() === MANIFEST_CONTAINER) {
      // Package Manager dependency manifest some packers embed.
      if (rest === "asset") {
        packageManagerManifest = entry.data;
      }
      continue;
    }
    let group = groups.get(container);
    if (group === undefined) {
      group = { order: order++ };
      groups.set(container, group);
      if (!isGuid(container)) {
        nonStandardGuids += 1;
      }
    }
    switch (rest) {
      case "pathname":
        group.pathname = decodePathname(entry.data);
        break;
      case "asset":
        group.asset = entry.data;
        break;
      case "asset.meta":
        group.meta = entry.data;
        break;
      case "preview.png":
        group.preview = entry.data;
        break;
      default:
        skippedTarEntries += 1;
        break;
    }
  }

  const entries: UnityPackageEntry[] = [];
  const seenPathnames = new Set<string>();
  let duplicatePathnames = 0;
  for (const [container, group] of groups) {
    if (group.pathname === undefined || group.pathname.length === 0) {
      skippedTarEntries += 1;
      continue;
    }
    const rawPath = group.pathname.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
    // Unity signals folders by omitting the asset file; a trailing "/" is a
    // third-party variant we tolerate.
    const isDirectory = rawPath.endsWith("/") || group.asset === undefined;
    const pathname = isDirectory ? rawPath.replace(/\/+$/, "") : rawPath;
    if (pathname.length === 0) {
      skippedTarEntries += 1;
      continue;
    }
    if (seenPathnames.has(pathname)) {
      duplicatePathnames += 1;
    }
    seenPathnames.add(pathname);
    const metaText = group.meta === undefined ? undefined : decodeUtf8(group.meta);
    entries.push({
      guid: container.toLowerCase(),
      pathname,
      isDirectory,
      asset: group.asset ?? new Uint8Array(0),
      meta: group.meta,
      metaText,
      metaInfo: metaText === undefined ? undefined : parseMetaText(metaText),
      preview: group.preview,
      size: group.asset?.length ?? 0,
    });
  }

  if (entries.length === 0) {
    throw new NotAUnityPackageError(
      "The archive is a valid tar.gz but contains no Unity package entries: no GUID directories with a pathname file were found.",
    );
  }

  const files = entries.filter((entry) => !entry.isDirectory).length;
  const stats: UnityPackageStats = {
    inputBytes,
    decompressedBytes,
    entries: entries.length,
    files,
    directories: entries.length - files,
    totalAssetBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    skippedTarEntries,
    nonStandardGuids,
    duplicatePathnames,
  };
  return { entries, tree: buildTree(entries), stats, icon, packageManagerManifest };
}
