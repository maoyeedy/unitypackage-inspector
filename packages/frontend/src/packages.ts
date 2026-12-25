/**
 * The package list and what is chosen in it. Every change returns a new state;
 * an item that did not change keeps its identity. No DOM, no Svelte.
 */
import type { ByteSource, UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import type { LoadFailure, PackageFile } from "./loading.js";

interface PackageBase {
  id: number;
  fileName: string;
  /** Kept for Retry and, once read, for the assets. */
  file: PackageFile;
}

export interface LoadingPackage extends PackageBase {
  status: "loading";
}

export interface FailedPackage extends PackageBase {
  status: "failed";
  failure: LoadFailure;
}

export interface ReadyPackage extends PackageBase {
  status: "ready";
  pkg: UnityPackageIndex;
  entryIndexes: Map<UnityPackageIndexEntry, number>;
  /** Re-opens the file's stream; assets are read lazily through it. */
  source: ByteSource;
}

export type PackageItem = LoadingPackage | FailedPackage | ReadyPackage;

export interface PackagesState {
  items: readonly PackageItem[];
  selectedId: number | null;
  /** The compared pair, as chosen; null or gone falls back in comparePair. */
  baseId: number | null;
  otherId: number | null;
  /** Counts what the user chose: a package, a compared one, a file. */
  choice: number;
  /** The batch whose selection was made for the user; empty once they choose. */
  auto: readonly number[];
}

export interface Removal {
  item: PackageItem;
  index: number;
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
  auto: [],
};

/** A choice by the user. */
export function choose(
  state: PackagesState,
  chosen: Partial<Pick<PackagesState, "selectedId" | "baseId" | "otherId">>,
): PackagesState {
  return { ...state, ...chosen, choice: state.choice + 1, auto: [] };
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

/** A package that can be shown, or is about to be, stays selected; else the first new one is. */
export function addPackages(state: PackagesState, added: readonly PackageItem[]): PackagesState {
  const selected = selectedItem(state);
  const keep = selected !== null && selected.status !== "failed";
  const items = [...state.items, ...added];
  const first = added[0];
  if (keep || first === undefined) return { ...state, items };
  // A new selection, so a later Undo leaves it alone.
  const auto = added.map((item) => item.id);
  return { ...state, items, selectedId: first.id, choice: state.choice + 1, auto };
}

/**
 * Replaces the item with the same id: a finished or restarted load. A removed one
 * stays removed. A selection made for the user moves off a file that failed, to
 * one of its batch that can be read.
 */
export function updatePackage(state: PackagesState, item: PackageItem): PackagesState {
  if (!state.items.some((each) => each.id === item.id)) return state;
  const items = state.items.map((each) => (each.id === item.id ? item : each));
  return { ...state, items, selectedId: shownAfter(state, items) };
}

function shownAfter(state: PackagesState, items: readonly PackageItem[]): number | null {
  const { selectedId, auto } = state;
  const selected = items.find((item) => item.id === selectedId);
  if (selected?.status !== "failed" || !auto.includes(selected.id)) return selectedId;
  const batch = auto.flatMap((id) => items.filter((item) => item.id === id));
  const next =
    batch.find((item) => item.status === "ready") ??
    batch.find((item) => item.status === "loading") ??
    batch[0];
  return next?.id ?? selectedId;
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
      index,
      selectedId: state.selectedId,
      baseId: state.baseId,
      otherId: state.otherId,
      choice: state.choice,
    },
  };
}

/**
 * Undo of removePackage: the item at its old place. The choice of that moment
 * comes back only when nothing was chosen since.
 */
export function restorePackage(state: PackagesState, removal: Removal): PackagesState {
  const items = [...state.items];
  items.splice(removal.index, 0, removal.item);
  if (state.choice !== removal.choice) return { ...state, items };
  const { selectedId, baseId, otherId } = removal;
  return { ...state, items, selectedId, baseId, otherId };
}
