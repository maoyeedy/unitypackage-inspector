/**
 * Pure formatting helpers shared by the pane components and the controller.
 * No DOM, no Svelte: directly unit-testable under bun test.
 */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unitIndex]}`;
}

/** "1 package" / "2 packages"; user-visible copy never carries "(s)". */
export function plural(count: number, noun: string): string {
  const suffix = count === 1 ? "" : /(s|x|z|ch|sh)$/.test(noun) ? "es" : "s";
  return `${count} ${noun}${suffix}`;
}

/** Directories carry no asset bytes: their size cell reads "-", not "0 B". */
export function formatEntrySize(entry: { isDirectory: boolean; size: number }): string {
  return entry.isDirectory ? "-" : formatBytes(entry.size);
}
