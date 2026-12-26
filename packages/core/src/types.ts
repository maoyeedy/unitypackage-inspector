export interface UnityMetaInfo {
  guid?: string;
  importer?: string;
  fileFormatVersion?: string;
  folderAsset?: boolean;
}

export interface UnityPackageEntry {
  /** GUID of the asset, taken from its container directory name. */
  guid: string;
  /** Normalized in-package path, e.g. "Assets/Scripts/Foo.cs". */
  pathname: string;
  /** True when this entry describes a directory (pathname ended with "/"). */
  isDirectory: boolean;
  /** Raw asset bytes. Empty when the entry carries no asset. */
  asset: Uint8Array;
  /** Raw asset.meta bytes, when present. */
  meta?: Uint8Array;
  /** Decoded asset.meta text, when present. */
  metaText?: string;
  /** Parsed subset of asset.meta, when present. */
  metaInfo?: UnityMetaInfo;
  /** preview.png bytes, when present. */
  preview?: Uint8Array;
  /** Byte length of the asset. */
  size: number;
}

export interface UnityPackageStats {
  /** Size of the gzipped input; absent when the source size is unknown. */
  inputBytes?: number;
  /** Size of the decompressed tar stream. */
  decompressedBytes: number;
  entries: number;
  files: number;
  directories: number;
  totalAssetBytes: number;
  /** Tar entries that were not part of the package layout. */
  skippedTarEntries: number;
  /** Container names that are not 32-char hex GUIDs. */
  nonStandardGuids: number;
  /** Entries whose pathname was already seen (duplicate GUID content). */
  duplicatePathnames: number;
}

export interface UnityPackage {
  entries: UnityPackageEntry[];
  tree: TreeNode;
  stats: UnityPackageStats;
  /** Root-level .icon.png / .icon.jpg bytes, when the package carries one. */
  icon?: Uint8Array;
  /** packagemanagermanifest/asset bytes, when a packer embedded one. */
  packageManagerManifest?: Uint8Array;
}

/**
 * A re-openable stream of a package's gzip bytes. Each open() call starts a
 * fresh pass over the source; gzip is sequential, so reaching one asset
 * always means re-reading from the start.
 */
export interface ByteSource {
  /** Total compressed bytes, when the caller knows them; feeds stats.inputBytes. */
  size?: number;
  /** Open a fresh stream over the compressed bytes. */
  open: () => ReadableStream<Uint8Array>;
}

/**
 * One package entry as produced by the streaming scan: metadata is kept,
 * asset bytes are read on demand through readAsset().
 */
export interface UnityPackageIndexEntry {
  /** GUID of the asset, taken from its container directory name. */
  guid: string;
  /** The container directory name as the archive spells it. Unlike guid, it
   * is different for every entry of the index. */
  container: string;
  /** Digest of the asset bytes; absent for directories. */
  contentHash?: string;
  /** Digest of an asset.meta over the scan's cap. */
  droppedMetaHash?: string;
  /** Normalized in-package path, e.g. "Assets/Scripts/Foo.cs". */
  pathname: string;
  /** True when the entry describes a directory (no asset file). */
  isDirectory: boolean;
  /** Asset byte length, from the tar header; 0 for directories. */
  size: number;
  /** How many asset members the container has; the last one is the file. */
  assetMembers?: number;
  /** Raw asset.meta bytes, when present. */
  meta?: Uint8Array;
  /** Decoded asset.meta text, when present. */
  metaText?: string;
  /** Parsed subset of asset.meta, when present. */
  metaInfo?: UnityMetaInfo;
  /** Size of an asset.meta over the scan's cap; its content is not kept. */
  droppedMetaSize?: number;
  /** preview.png bytes, when present. */
  preview?: Uint8Array;
  /** Materialize this entry's asset; re-reads the source (one archive pass). */
  readAsset: () => Promise<Uint8Array>;
}

/**
 * The streaming counterpart of UnityPackage: same grouping, tree and stats,
 * but assets are lazy, so peak memory is bounded by the small members.
 */
export interface UnityPackageIndex {
  entries: UnityPackageIndexEntry[];
  tree: TreeNode<UnityPackageIndexEntry>;
  stats: UnityPackageStats;
  /** Root-level .icon.png / .icon.jpg bytes, when the package carries one. */
  icon?: Uint8Array;
  /** packagemanagermanifest/asset bytes, when a packer embedded one. */
  packageManagerManifest?: Uint8Array;
}

export interface TreeNode<E = UnityPackageEntry> {
  name: string;
  path: string;
  type: "dir" | "file";
  children?: TreeNode<E>[];
  entry?: E;
}
