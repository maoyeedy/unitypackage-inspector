import { collectBytes } from "./bytes.js";
import {
  CorruptArchiveError,
  NotAUnityPackageError,
  PackageTooLargeError,
  UnityPackageError,
} from "./errors.js";
import { classifyStreamError, gunzip, gunzipStream, withoutZeroPadding } from "./gunzip.js";
import { HASH_BLOCK_SIZE, hashContent } from "./hash.js";
import { isGuid, parseMetaText } from "./meta.js";
import { pathKey } from "./paths.js";
import type { TarEntry } from "./tar.js";
import { readTar, readTarStream } from "./tar.js";
import { decodeUtf8 } from "./text.js";
import { buildTree } from "./tree.js";
import type {
  ByteSource,
  UnityMetaInfo,
  UnityPackage,
  UnityPackageEntry,
  UnityPackageIndex,
  UnityPackageIndexEntry,
  UnityPackageStats,
} from "./types.js";

const ROOT_ICON_FILES = new Set([".icon.png", ".icon.jpg"]);
const MANIFEST_CONTAINER = "packagemanagermanifest";
/** The signature of a signed package (Unity 6.6+). It is not verified here. */
const SIGNATURE_MEMBER = "package/.attestation.p7m";

/**
 * Streaming scans keep only small members in memory, and this is the cap for
 * each. Real pathname / preview members are a few KB at most; anything beyond
 * the cap is treated as absent and counted in skippedTarEntries.
 */
export const SMALL_MEMBER_LIMIT = 1024 * 1024;

/**
 * The cap for asset.meta. A large sprite sheet or clip list can pass 1 MiB,
 * and a file written without its .meta loses its GUID. An entry whose .meta is
 * over this cap carries droppedMetaSize.
 */
export const META_MEMBER_LIMIT = 16 * 1024 * 1024;

/** All the small members one scan keeps, over every entry together. */
export const SCAN_MEMORY_LIMIT = 256 * 1024 * 1024;

/** Charged per entry on top of its members, so that entry count is bounded. */
const ENTRY_COST = 1024;

/** Charged per folder level of a pathname: its tree row measures 250 to 420 bytes. */
const SEGMENT_COST = 512;

/**
 * What a pathname costs beyond its own bytes: a tree row per level, and the
 * key of each folder prefix that planning an extraction builds.
 */
function pathCost(pathname: string): number {
  let prefix = 0;
  let cost = 0;
  for (const segment of pathname.split(/[\\/]+/)) {
    prefix += segment.length + 1;
    cost += SEGMENT_COST + prefix;
  }
  return cost;
}

export interface ScanLimits {
  metaBytes?: number;
  totalBytes?: number;
}

/** A tar member, as the grouper sees it. */
type MemberRole = "skip" | "icon" | "manifest" | "group" | "ignore";

interface MemberInfo {
  /** Whether the streaming driver must collect this member's bytes. */
  interest: "asset" | "bytes" | "none";
  role: MemberRole;
  container?: string;
  member?: string;
}

/**
 * Classify one tar member by name and typeflag. This is the single source
 * of truth for what a member means; both the buffered grouping (which
 * always has bytes) and the streaming scan (which reads only what this
 * says it needs) consume it.
 */
function memberInfo(name: string, typeflag: string): MemberInfo {
  if (typeflag !== "0" && typeflag !== "5") {
    return { interest: "none", role: "skip" };
  }
  if (typeflag === "0" && name === SIGNATURE_MEMBER) {
    return { interest: "none", role: "ignore" };
  }
  const slash = name.indexOf("/");
  if (slash === -1) {
    // Store packages write their folder headers without the slash.
    if (typeflag === "5" && (isGuid(name) || name.toLowerCase() === MANIFEST_CONTAINER)) {
      return { interest: "none", role: "ignore" };
    }
    if (typeflag === "0" && ROOT_ICON_FILES.has(name)) {
      return { interest: "bytes", role: "icon" };
    }
    return { interest: "none", role: "skip" };
  }
  const container = name.slice(0, slash);
  const rest = name.slice(slash + 1);
  if (container.length === 0) {
    return { interest: "none", role: "skip" };
  }
  if (rest.length === 0) {
    // The GUID container directory header itself.
    return { interest: "none", role: "ignore" };
  }
  if (container.toLowerCase() === MANIFEST_CONTAINER) {
    // Package Manager dependency manifest some packers embed.
    return rest === "asset"
      ? { interest: "bytes", role: "manifest", container, member: rest }
      : { interest: "none", role: "manifest", container, member: rest };
  }
  switch (rest) {
    case "asset":
      return { interest: "asset", role: "group", container, member: rest };
    case "pathname":
    case "asset.meta":
    case "preview.png":
      return { interest: "bytes", role: "group", container, member: rest };
    default:
      return { interest: "none", role: "group", container, member: rest };
  }
}

/** What the streaming scan learns about a member whose bytes it does not keep. */
interface MemberHashes {
  content?: string;
  droppedMeta?: string;
}

interface RawGroup {
  contentHash?: string;
  droppedMetaHash?: string;
  pathname?: string;
  hasAsset: boolean;
  assetBytes?: Uint8Array;
  assetSize: number;
  assetMembers?: number;
  meta?: Uint8Array;
  droppedMetaSize?: number;
  preview?: Uint8Array;
}

/**
 * Incremental grouping of tar members into the Unity package layout.
 * Shared by the buffered parse (which keeps every member's bytes) and the
 * streaming scan (which keeps only small members and asset sizes), so the
 * two paths cannot drift apart.
 */
class PackageGrouper {
  private readonly groups = new Map<string, RawGroup>();
  private icon: Uint8Array | undefined;
  private manifest: Uint8Array | undefined;
  private skippedTarEntries = 0;
  private nonStandardGuids = 0;

  /**
   * Feed one tar member. `data` is the member's bytes when the caller
   * collected them; `undefined` means "not collected" (streaming scan for
   * assets, or a small member over the cap), which drops the member.
   */
  push(
    name: string,
    typeflag: string,
    size: number,
    data: Uint8Array | undefined,
    hashes: MemberHashes = {},
  ): void {
    const info = memberInfo(name, typeflag);
    switch (info.role) {
      case "ignore":
        return;
      case "skip":
        this.skippedTarEntries += 1;
        return;
      case "icon":
        if (data !== undefined) {
          this.icon = data;
        } else {
          this.skippedTarEntries += 1;
        }
        return;
      case "manifest":
        if (info.member === "asset") {
          if (data !== undefined) {
            this.manifest = data;
          } else {
            this.skippedTarEntries += 1;
          }
        }
        return;
      case "group": {
        const container = info.container ?? "";
        let group = this.groups.get(container);
        if (group === undefined) {
          group = { hasAsset: false, assetSize: 0 };
          this.groups.set(container, group);
          if (!isGuid(container)) {
            this.nonStandardGuids += 1;
          }
        }
        switch (info.member ?? "") {
          case "asset":
            group.hasAsset = true;
            group.assetBytes = data;
            group.assetSize = size;
            group.assetMembers = (group.assetMembers ?? 0) + 1;
            group.contentHash = hashes.content;
            break;
          case "pathname":
            if (data === undefined) {
              this.skippedTarEntries += 1;
              break;
            }
            group.pathname = decodePathname(data);
            break;
          case "asset.meta":
            if (data === undefined) {
              this.skippedTarEntries += 1;
              group.droppedMetaSize = size;
              group.droppedMetaHash = hashes.droppedMeta;
              break;
            }
            group.meta = data;
            break;
          case "preview.png":
            if (data === undefined) {
              this.skippedTarEntries += 1;
              break;
            }
            group.preview = data;
            break;
          default:
            this.skippedTarEntries += 1;
            break;
        }
        return;
      }
    }
  }

  resolve(): Grouping {
    const entries: ResolvedEntry[] = [];
    const seenPathnames = new Set<string>();
    let duplicatePathnames = 0;
    let skippedTarEntries = this.skippedTarEntries;
    for (const [container, group] of this.groups) {
      if (group.pathname === undefined || group.pathname.length === 0) {
        skippedTarEntries += 1;
        continue;
      }
      const rawPath = group.pathname.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
      // Unity signals folders by omitting the asset file; a trailing "/" is a
      // third-party variant we tolerate.
      const isDirectory = rawPath.endsWith("/") || !group.hasAsset;
      const pathname = isDirectory ? rawPath.replace(/\/+$/, "") : rawPath;
      if (pathname.length === 0) {
        skippedTarEntries += 1;
        continue;
      }
      // Duplicates are Windows-style: names differing only in capitalization
      // collide on case-insensitive filesystems and count as duplicates too.
      const duplicateKey = pathKey(pathname);
      if (seenPathnames.has(duplicateKey)) {
        duplicatePathnames += 1;
      }
      seenPathnames.add(duplicateKey);
      const metaText = group.meta === undefined ? undefined : decodeUtf8(group.meta);
      entries.push({
        guid: container.toLowerCase(),
        container,
        contentHash: group.hasAsset ? group.contentHash : undefined,
        droppedMetaHash: group.meta === undefined ? group.droppedMetaHash : undefined,
        pathname,
        isDirectory,
        size: group.hasAsset ? (group.assetBytes?.length ?? group.assetSize) : 0,
        hasAsset: group.hasAsset,
        assetMembers: group.assetMembers,
        assetBytes: group.hasAsset ? group.assetBytes : undefined,
        meta: group.meta,
        metaText,
        metaInfo: metaText === undefined ? undefined : parseMetaText(metaText),
        droppedMetaSize: group.meta === undefined ? group.droppedMetaSize : undefined,
        preview: group.preview,
      });
    }
    return {
      entries,
      duplicatePathnames,
      skippedTarEntries,
      nonStandardGuids: this.nonStandardGuids,
      icon: this.icon,
      manifest: this.manifest,
    };
  }
}

interface ResolvedEntry {
  guid: string;
  container: string;
  contentHash: string | undefined;
  droppedMetaHash: string | undefined;
  pathname: string;
  isDirectory: boolean;
  size: number;
  hasAsset: boolean;
  assetMembers: number | undefined;
  assetBytes: Uint8Array | undefined;
  meta: Uint8Array | undefined;
  metaText: string | undefined;
  metaInfo: UnityMetaInfo | undefined;
  droppedMetaSize: number | undefined;
  preview: Uint8Array | undefined;
}

interface Grouping {
  entries: ResolvedEntry[];
  duplicatePathnames: number;
  skippedTarEntries: number;
  nonStandardGuids: number;
  icon: Uint8Array | undefined;
  manifest: Uint8Array | undefined;
}

/**
 * Decode a pathname payload: real packages have been seen with trailing
 * newlines, NUL bytes and stray extra lines; keep the first clean line.
 */
function decodePathname(data: Uint8Array): string {
  const text = decodeUtf8(data).replace(/\0+$/, "");
  return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

function packageStats(
  grouping: Grouping,
  inputBytes: number | undefined,
  decompressedBytes: number,
): UnityPackageStats {
  const files = grouping.entries.filter((entry) => !entry.isDirectory).length;
  return {
    inputBytes,
    decompressedBytes,
    entries: grouping.entries.length,
    files,
    directories: grouping.entries.length - files,
    totalAssetBytes: grouping.entries.reduce((sum, entry) => sum + entry.size, 0),
    skippedTarEntries: grouping.skippedTarEntries,
    nonStandardGuids: grouping.nonStandardGuids,
    duplicatePathnames: grouping.duplicatePathnames,
  };
}

function requireEntries(grouping: Grouping): void {
  if (grouping.entries.length === 0) {
    throw new NotAUnityPackageError(
      "The archive is a valid tar.gz but contains no Unity package entries: no GUID directories with a pathname file were found.",
    );
  }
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
  const grouper = new PackageGrouper();
  for (const entry of tar) {
    grouper.push(entry.name, entry.typeflag, entry.size, entry.data);
  }
  const grouping = grouper.resolve();
  requireEntries(grouping);
  const entries: UnityPackageEntry[] = grouping.entries.map((resolved) => ({
    guid: resolved.guid,
    pathname: resolved.pathname,
    isDirectory: resolved.isDirectory,
    asset: resolved.assetBytes ?? new Uint8Array(0),
    meta: resolved.meta,
    metaText: resolved.metaText,
    metaInfo: resolved.metaInfo,
    preview: resolved.preview,
    size: resolved.size,
  }));
  return {
    entries,
    tree: buildTree(entries),
    stats: packageStats(grouping, inputBytes, decompressedBytes),
    icon: grouping.icon,
    packageManagerManifest: grouping.manifest,
  };
}

function createCountingStream(counter: { value: number }): TransformStream<Uint8Array, Uint8Array> {
  return new TransformStream({
    transform(chunk, controller) {
      counter.value += chunk.length;
      controller.enqueue(chunk);
    },
  });
}

async function readAssetBytes(source: ByteSource, container: string): Promise<Uint8Array> {
  let bytes: Uint8Array | undefined;
  for await (const asset of streamAssets(source)) {
    if (asset.container === container) {
      // Duplicate containers overwrite: the last one wins, like the grouping.
      bytes = await collectBytes(asset.content);
    }
  }
  return bytes ?? new Uint8Array(0);
}

function toIndexEntry(resolved: ResolvedEntry, source: ByteSource): UnityPackageIndexEntry {
  return {
    guid: resolved.guid,
    container: resolved.container,
    contentHash: resolved.contentHash,
    droppedMetaHash: resolved.droppedMetaHash,
    pathname: resolved.pathname,
    isDirectory: resolved.isDirectory,
    size: resolved.size,
    assetMembers: resolved.assetMembers,
    meta: resolved.meta,
    metaText: resolved.metaText,
    metaInfo: resolved.metaInfo,
    droppedMetaSize: resolved.droppedMetaSize,
    preview: resolved.preview,
    readAsset: () => readAssetBytes(source, resolved.container),
  };
}

/**
 * Scan a package without buffering it: one pass over the gzip stream,
 * keeping only small members (pathname, meta, preview, icon, manifest) plus
 * the size and hash of each asset. Assets are read on demand through the
 * returned entries' readAsset().
 */
export async function scanUnityPackage(
  source: ByteSource,
  limits: ScanLimits = {},
): Promise<UnityPackageIndex> {
  // Browsers leave it out on plain HTTP; content hashes need it.
  if (globalThis.crypto?.subtle === undefined) {
    throw new UnityPackageError(
      "Packages cannot be read on this address: open the page over HTTPS or on localhost.",
    );
  }
  try {
    return await scanOnce(source, limits);
  } catch (error) {
    const unpadded =
      error instanceof CorruptArchiveError ? await withoutZeroPadding(source) : undefined;
    if (unpadded === undefined) {
      throw error;
    }
    const index = await scanOnce(unpadded, limits);
    unpaddedSources.set(source, unpadded);
    return index;
  }
}

/** Sources whose scan found padding, so that streamAssets leaves it out too. */
const unpaddedSources = new WeakMap<ByteSource, ByteSource>();

async function scanOnce(source: ByteSource, limits: ScanLimits): Promise<UnityPackageIndex> {
  const metaLimit = limits.metaBytes ?? META_MEMBER_LIMIT;
  const totalLimit = limits.totalBytes ?? SCAN_MEMORY_LIMIT;
  let kept = 0;
  const charge = (bytes: number): void => {
    kept += bytes;
    if (kept > totalLimit) {
      throw new PackageTooLargeError(
        `The package needs more than ${Math.round(totalLimit / (1024 * 1024))} MiB of memory for its paths, .meta files and previews. It was not read.`,
      );
    }
  };
  const containers = new Set<string>();
  const block = new Uint8Array(HASH_BLOCK_SIZE);
  const grouper = new PackageGrouper();
  const counter = { value: 0 };
  const stream = gunzipStream(source.open()).pipeThrough(createCountingStream(counter));
  try {
    for await (const member of readTarStream(stream)) {
      const info = memberInfo(member.name, member.typeflag);
      if (info.role === "group" && !containers.has(info.container ?? "")) {
        containers.add(info.container ?? "");
        charge(ENTRY_COST + (info.container?.length ?? 0));
      }
      let data: Uint8Array | undefined;
      const hashes: MemberHashes = {};
      if (info.interest === "asset") {
        hashes.content = await hashContent(member.content, block);
      } else if (info.interest === "bytes") {
        const isMeta = info.member === "asset.meta";
        const limit = isMeta ? metaLimit : SMALL_MEMBER_LIMIT;
        if (member.size <= limit) {
          charge(member.size);
          data = await collectBytes(member.content);
          if (info.member === "pathname") {
            charge(pathCost(decodePathname(data)));
          }
        } else if (isMeta) {
          hashes.droppedMeta = await hashContent(member.content, block);
        }
      }
      grouper.push(member.name, member.typeflag, member.size, data, hashes);
    }
    // Drain the tail so the byte counter covers the whole gunzip output
    // and a corrupt tail fails like the buffered path.
    const drain = stream.getReader();
    try {
      for (;;) {
        const result = await drain.read();
        if (result.done) {
          break;
        }
      }
    } finally {
      try {
        drain.releaseLock();
      } catch {
        // A rejected read may keep the lock; cancel below still runs.
      }
    }
  } catch (error) {
    throw classifyStreamError(error);
  } finally {
    await stream.cancel().catch(() => undefined);
  }
  const decompressedBytes = counter.value;
  const grouping = grouper.resolve();
  requireEntries(grouping);
  const entries = grouping.entries.map((resolved) => toIndexEntry(resolved, source));
  return {
    entries,
    tree: buildTree(entries),
    stats: packageStats(grouping, source.size, decompressedBytes),
    icon: grouping.icon,
    packageManagerManifest: grouping.manifest,
  };
}

/** One asset member surfaced by streamAssets(). */
export interface AssetStream {
  /** GUID of the container this asset belongs to. */
  guid: string;
  /** The container's name as the archive spells it; matches the index entry. */
  container: string;
  /** Asset byte length. */
  size: number;
  /** Asset bytes in stream order; single pass, current member only. */
  content: AsyncIterable<Uint8Array>;
}

/**
 * Stream every asset member of a package in archive order, one asset at a
 * time: reading each member's content as it is yielded and never holding
 * more than one asset in memory. A single pass extracts or zips a package
 * of any size.
 */
export async function* streamAssets(source: ByteSource): AsyncGenerator<AssetStream> {
  const stream = gunzipStream((unpaddedSources.get(source) ?? source).open());
  try {
    for await (const member of readTarStream(stream)) {
      const info = memberInfo(member.name, member.typeflag);
      if (info.role !== "group" || info.member !== "asset") {
        continue;
      }
      yield {
        guid: (info.container ?? "").toLowerCase(),
        container: info.container ?? "",
        size: member.size,
        content: member.content,
      };
    }
  } catch (error) {
    throw classifyStreamError(error);
  } finally {
    await stream.cancel().catch(() => undefined);
  }
}
