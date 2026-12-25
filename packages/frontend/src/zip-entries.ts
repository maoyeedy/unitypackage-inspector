import type {
  ByteSource,
  ExtractPlan,
  ExtractRules,
  UnityPackageIndex,
  UnityPackageIndexEntry,
  ZipStreamEntry,
} from "@upi/core";
import { safeSegments, streamAssets, writesMeta } from "@upi/core";

async function* bytesOnce(data: Uint8Array): AsyncGenerator<Uint8Array> {
  yield data;
}

/** The path inside the zip: sanitized, so no unzip tool can be led outside. */
function zipName(entry: UnityPackageIndexEntry): string {
  return (safeSegments(entry.pathname) ?? []).join("/");
}

/**
 * The planned files of a package as zip entries: assets in one streaming
 * pass, then the .meta sidecars, folder metas included.
 */
export async function* zipPackageEntries(
  index: UnityPackageIndex,
  source: ByteSource,
  plan: ExtractPlan,
  rules: ExtractRules,
): AsyncGenerator<ZipStreamEntry> {
  const byContainer = new Map<string, UnityPackageIndexEntry>();
  for (const entry of index.entries) {
    byContainer.set(entry.container, entry);
  }
  // A zip holds a name once, so only the last asset member of a container goes in.
  const seen = new Map<UnityPackageIndexEntry, number>();
  for await (const asset of streamAssets(source)) {
    const entry = byContainer.get(asset.container);
    if (entry === undefined || entry.isDirectory || !plan.entries.has(entry)) {
      continue;
    }
    const nth = (seen.get(entry) ?? 0) + 1;
    seen.set(entry, nth);
    if (nth < (entry.assetMembers ?? 1)) {
      continue;
    }
    yield { name: zipName(entry), size: asset.size, data: asset.content };
  }
  for (const entry of plan.entries) {
    if (entry.meta !== undefined && writesMeta(entry, rules)) {
      yield {
        name: `${zipName(entry)}.meta`,
        size: entry.meta.length,
        data: bytesOnce(entry.meta),
      };
    }
  }
}
