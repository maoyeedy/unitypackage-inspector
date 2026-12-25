export { collectBytes } from "./bytes.js";
export {
  CorruptArchiveError,
  NotAUnityPackageError,
  NotGzipError,
  PackageTooLargeError,
  UnityPackageError,
} from "./errors.js";
export type { ExtractOmissions, ExtractPlan, ExtractRules } from "./extract-rules.js";
export { isProjectSettingsPath, planExtract, writesMeta } from "./extract-rules.js";
export { gunzip, gunzipStream, toArrayBuffer } from "./gunzip.js";
export { isGuid, parseMetaText } from "./meta.js";
export { isWindowsSafeName, looksLikeShortName, pathKey, safeSegments } from "./paths.js";
export type { TarEntry, TarStreamEntry } from "./tar.js";
export { readTar, readTarStream } from "./tar.js";
export { buildTree } from "./tree.js";
export type {
  ByteSource,
  TreeNode,
  UnityMetaInfo,
  UnityPackage,
  UnityPackageEntry,
  UnityPackageIndex,
  UnityPackageIndexEntry,
  UnityPackageStats,
} from "./types.js";
export type { AssetStream, ScanLimits } from "./unitypackage.js";
export {
  META_MEMBER_LIMIT,
  parseUnityPackage,
  parseUnityPackageFromTar,
  SCAN_MEMORY_LIMIT,
  SMALL_MEMBER_LIMIT,
  scanUnityPackage,
  streamAssets,
} from "./unitypackage.js";
export type { ZipEntryInput, ZipStreamEntry } from "./zip.js";
export { crc32, createZip, createZipStream } from "./zip.js";
