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
  /** Size of the gzipped input. */
  inputBytes: number;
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

export interface TreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  children?: TreeNode[];
  entry?: UnityPackageEntry;
}
