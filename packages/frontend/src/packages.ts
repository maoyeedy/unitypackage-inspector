/**
 * The package list and what is chosen in it. Every change returns a new state;
 * an item that did not change keeps its identity. No DOM, no Svelte.
 */
import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { taskQueue } from "./loading.js";

interface PackageBase {
  id: number;
  fileName: string;
  /** The file, read again for the assets. */
  file: Blob;
  /** What tells its content apart, see contentKey; null or missing matches nothing. */
  key?: string | null;
}

export interface LoadingPackage extends PackageBase {
  status: "loading";
}

export interface ReadyPackage extends PackageBase {
  status: "ready";
  pkg: UnityPackageIndex;
  entryIndexes: Map<UnityPackageIndexEntry, number>;
  /** Re-opens the file's stream; assets are read lazily through it. */
  source: ByteSource;
}

/** A file that fails to load leaves the list, so it has no state of its own here. */
export type PackageItem = LoadingPackage | ReadyPackage;

export interface PackagesState {
  items: readonly PackageItem[];
  selectedId: number | null;
  /** The compared pair, as chosen; null or gone falls back in comparePair. */
  baseId: number | null;
  otherId: number | null;
  /** Counts what the user chose: a package, a compared one, a file. */
  choice: number;
}

export interface Removal {
  item: PackageItem;
  selectedId: number | null;
  baseId: number | null;
  otherId: number | null;
  choice: number;
}

export const NO_PACKAGES: PackagesState = {
  items: [],
  selectedId: null,
  baseId: null,
  otherId: null,
  choice: 0,
};

/** A choice by the user. */
export function choose(
  state: PackagesState,
  chosen: Partial<Pick<PackagesState, "selectedId" | "baseId" | "otherId">>,
): PackagesState {
  return { ...state, ...chosen, choice: state.choice + 1 };
}

/** What Enter in the package filter opens. */
export function enterPick(
  shown: readonly { id: number }[],
  query: string,
  selectedId: number | null,
): number | undefined {
  const current = query.trim() === "" ? shown.find((item) => item.id === selectedId) : undefined;
  return (current ?? shown[0])?.id;
}

export function readyPackages(state: PackagesState): ReadyPackage[] {
  return state.items.filter((item) => item.status === "ready");
}

export function selectedItem(state: PackagesState): PackageItem | null {
  return state.items.find((item) => item.id === state.selectedId) ?? null;
}

/** The package whose data the panes may show: never another one's while this one is not read. */
export function currentPackage(state: PackagesState): ReadyPackage | null {
  const item = selectedItem(state);
  return item?.status === "ready" ? item : null;
}

/** The two packages Compare shows: the chosen ones, else the first two that differ. */
export function comparePair(
  state: PackagesState,
): { base: ReadyPackage; other: ReadyPackage } | null {
  const ready = readyPackages(state);
  const base = ready.find((item) => item.id === state.baseId) ?? ready[0];
  if (base === undefined) return null;
  const other =
    ready.find((item) => item.id === state.otherId && item.id !== base.id) ??
    ready.find((item) => item.id !== base.id);
  return other === undefined ? null : { base, other };
}

/**
 * The pair, when both sides are there. Both are read every time: a derived value
 * that is not read keeps its last package in memory.
 */
export function bothSides<T>(
  base: () => T | null,
  other: () => T | null,
): { base: T; other: T } | null {
  const first = base();
  const second = other();
  return first === null || second === null ? null : { base: first, other: second };
}

/**
 * The size and the last 8 bytes of a gzip file: unequal keys are unequal content. Equal keys only
 * pick the files to compare, as zero padding and damage leave them equal. Null for anything else.
 */
export async function contentKey(file: Blob): Promise<string | null> {
  try {
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (head[0] !== 0x1f || head[1] !== 0x8b) return null;
    const tail = new Uint8Array(await file.slice(-8).arrayBuffer());
    return `${file.size}:${tail.join(".")}`;
  } catch {
    // The load says why the file cannot be read.
    return null;
  }
}

/** Bytes compared at a time. */
const COMPARE_CHUNK = 4 * 1024 * 1024;

async function sameContent(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false;
  try {
    for (let at = 0; at < a.size; at += COMPARE_CHUNK) {
      const [one, two] = await Promise.all(
        [a, b].map(
          async (blob) => new Uint8Array(await blob.slice(at, at + COMPARE_CHUNK).arrayBuffer()),
        ),
      );
      if (one!.length !== two!.length || one!.some((byte, i) => byte !== two![i])) return false;
    }
    return true;
  } catch {
    // A file that cannot be read is nobody's copy; its load says why.
    return false;
  }
}

/** What tells whether two files are the same: the key picks, the content decides. */
interface Content {
  file: Blob;
  key?: string | null;
}

/** The loaded package with exactly this content. One still loading may fail, so it is nobody's original. */
async function originalOf(state: PackagesState, copy: Content): Promise<ReadyPackage | undefined> {
  if (!copy.key) return undefined;
  for (const item of readyPackages(state)) {
    if (item.key === copy.key && (await sameContent(item.file, copy.file))) return item;
  }
  return undefined;
}

/** Parts files to add from copies of loaded packages. */
export async function splitRepeats<T extends LoadingPackage>(
  state: PackagesState,
  files: readonly T[],
): Promise<{ added: T[]; repeats: { fileName: string; original: ReadyPackage }[] }> {
  const added: T[] = [];
  const repeats: { fileName: string; original: ReadyPackage }[] = [];
  for (const file of files) {
    const original = await originalOf(state, file);
    if (original === undefined) added.push(file);
    else repeats.push({ fileName: file.fileName, original });
  }
  return { added, repeats };
}

/**
 * Puts each finished load in the list, one at a time, so that equal files loading together end as
 * one. Returns the original when the load turns out to be its copy, and takes the copy out.
 */
export function intake(
  get: () => PackagesState,
  set: (state: PackagesState) => void,
): (loaded: ReadyPackage) => Promise<ReadyPackage | undefined> {
  const oneAtATime = taskQueue(1);
  return (loaded) =>
    oneAtATime(async () => {
      let original = await originalOf(get(), loaded);
      // It may have been removed while the two were compared.
      if (original !== undefined && !get().items.includes(original))
        original = await originalOf(get(), loaded);
      const state = get();
      if (original === undefined) {
        set(updatePackage(state, loaded));
      } else if (state.items.some((item) => item.id === loaded.id)) {
        const items = state.items.filter((item) => item.id !== loaded.id);
        const selectedId = state.selectedId === loaded.id ? original.id : state.selectedId;
        set({ ...state, items, selectedId });
      }
      return original;
    });
}

/** A package that is shown, or is about to be, stays selected; else the first new one is. */
export function addPackages(state: PackagesState, added: readonly PackageItem[]): PackagesState {
  const items = [...state.items, ...added];
  const first = added[0];
  if (selectedItem(state) !== null || first === undefined) return { ...state, items };
  // A new selection, so a later Undo leaves it alone.
  return { ...state, items, selectedId: first.id, choice: state.choice + 1 };
}

/** Replaces the item with the same id: a finished load. A removed one stays removed. */
export function updatePackage(state: PackagesState, item: PackageItem): PackagesState {
  if (!state.items.some((each) => each.id === item.id)) return state;
  return { ...state, items: state.items.map((each) => (each.id === item.id ? item : each)) };
}

/** Takes a failed load out of the list. A selection on it moves to one that can be read. */
export function failPackage(state: PackagesState, id: number): PackagesState {
  const items = state.items.filter((item) => item.id !== id);
  if (items.length === state.items.length || state.selectedId !== id) return { ...state, items };
  const next = items.find((item) => item.status === "ready") ?? items[0];
  return { ...state, items, selectedId: next?.id ?? null };
}

export function removePackage(
  state: PackagesState,
  id: number,
): { state: PackagesState; removal: Removal } | null {
  const index = state.items.findIndex((item) => item.id === id);
  const item = state.items[index];
  if (item === undefined) return null;
  const items = state.items.filter((each) => each !== item);
  const next = items.find((each) => each.status === "ready") ?? items[0];
  return {
    state: {
      ...state,
      items,
      selectedId: state.selectedId === id ? (next?.id ?? null) : state.selectedId,
    },
    removal: {
      item,
      selectedId: state.selectedId,
      baseId: state.baseId,
      otherId: state.otherId,
      choice: state.choice,
    },
  };
}

/**
 * Undo of removePackage, in any order: ids grow with each file added, so they give the old place.
 * When nothing was chosen since the removal, `shown` is selected again if it is back. With nothing
 * selected, one is selected whatever was chosen.
 */
export function restorePackage(
  state: PackagesState,
  removal: Removal,
  shown: number | null = removal.selectedId,
): PackagesState {
  const items = [...state.items, removal.item].sort((a, b) => a.id - b.id);
  if (state.choice !== removal.choice && selectedItem(state) !== null) return { ...state, items };
  const back = items.some((item) => item.id === shown) ? shown : state.selectedId;
  const { baseId, otherId } = removal;
  // The choices made since are gone with the selection, so the next one back may still move it.
  const { choice } = removal;
  return { ...state, items, selectedId: back ?? removal.item.id, baseId, otherId, choice };
}

/** The undo list without the packages that were added again. */
export async function forgetRemoved(
  removals: readonly Removal[],
  added: Content,
): Promise<Removal[]> {
  const left: Removal[] = [];
  for (const removal of removals) {
    const { key, file } = removal.item;
    if (!key || key !== added.key || !(await sameContent(file, added.file))) left.push(removal);
  }
  return left;
}

/** Undo of the removals one press or click takes back: newest first. */
export function bringBack(
  state: PackagesState,
  taken: readonly Removal[],
  shown: number | null,
): PackagesState {
  return taken.toReversed().reduce((next, removal) => restorePackage(next, removal, shown), state);
}

/**
 * What Ctrl+Z takes back: everything, which is what Undo and Restore offer. `rowsFrom` is where
 * the removed rows of the open package list begin; there it is the newest row only.
 */
export function keyTakes(
  removals: readonly Removal[],
  rowsFrom: number | null,
): readonly Removal[] {
  return rowsFrom !== null && removals.length > rowsFrom ? removals.slice(-1) : removals;
}
