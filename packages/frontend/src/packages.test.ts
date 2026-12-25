import { describe, expect, test } from "bun:test";
import {
  addPackages,
  bothSides,
  choose,
  comparePair,
  enterPick,
  currentPackage,
  NO_PACKAGES,
  removePackage,
  restorePackage,
  updatePackage,
  type PackageItem,
  type PackagesState,
  type ReadyPackage,
} from "./packages.js";

const file = { size: 0, stream: () => new ReadableStream<Uint8Array>() };
const loading = (id: number): PackageItem => ({ id, fileName: `${id}`, file, status: "loading" });
// The list never looks inside a read package.
const ready = (id: number) =>
  ({ id, fileName: `${id}`, file, status: "ready" }) as unknown as ReadyPackage;
const failed = (id: number): PackageItem => ({
  id,
  fileName: `${id}`,
  file,
  status: "failed",
  failure: { kind: "damaged", message: "cut" },
});
const ids = (state: PackagesState) => state.items.map((item) => item.id);

describe("package list", () => {
  test("a failed load never leaves the previous package's data", () => {
    const first = addPackages(NO_PACKAGES, [ready(1), loading(2)]);
    const second = choose(first, { selectedId: 2 });
    expect(currentPackage(second)).toBeNull();
    expect(currentPackage(updatePackage(second, failed(2)))).toBeNull();
    expect(currentPackage(updatePackage(second, ready(2)))?.id).toBe(2);
  });

  test("a load that finishes after its removal adds nothing", () => {
    const state = addPackages(NO_PACKAGES, [loading(1)]);
    const gone = removePackage(state, 1)?.state ?? state;
    expect(ids(updatePackage(gone, ready(1)))).toEqual([]);
  });

  test("remove then undo restores order and choice", () => {
    const start: PackagesState = {
      items: [ready(1), ready(2), ready(3)],
      selectedId: 2,
      baseId: 2,
      otherId: 3,
      choice: 0,
      auto: [],
    };
    for (const id of [1, 2, 3]) {
      const result = removePackage(start, id);
      if (result === null) throw new Error("not removed");
      expect(ids(result.state)).toEqual([1, 2, 3].filter((each) => each !== id));
      expect(restorePackage(result.state, result.removal)).toEqual(start);
    }
  });

  test("a new load takes the selection only when nothing is shown or coming", () => {
    const cases: Array<[string, PackageItem, number]> = [
      ["ready", ready(1), 1],
      ["loading", loading(1), 1],
      ["failed", failed(1), 2],
    ];
    for (const [name, item, selected] of cases) {
      const state = addPackages(addPackages(NO_PACKAGES, [item]), [loading(2)]);
      expect([name, state.selectedId]).toEqual([name, selected]);
    }
  });

  test("compare takes read packages only", () => {
    const state = addPackages(NO_PACKAGES, [loading(1), ready(2), failed(3), ready(4)]);
    const pair = comparePair({ ...state, baseId: 1 });
    expect([pair?.base.id, pair?.other.id]).toEqual([2, 4]);
  });

  test("undo changes the selection only when nothing was chosen since the removal", () => {
    const start = choose(addPackages(NO_PACKAGES, [ready(1), ready(2), ready(3)]), {
      selectedId: 2,
    });
    const cases: Array<[string, number, number | null, number]> = [
      ["another package removed, then one opened", 3, 1, 1],
      ["the selected one removed, then one opened", 2, 3, 3],
      ["the selected one removed, then a file of its stand-in selected", 2, 1, 1],
      ["the selected one removed, nothing chosen", 2, null, 2],
    ];
    for (const [name, removed, chosen, selected] of cases) {
      const result = removePackage(start, removed);
      if (result === null) throw new Error("not removed");
      const after = chosen === null ? result.state : choose(result.state, { selectedId: chosen });
      const restored = restorePackage(after, result.removal);
      expect([name, restored.selectedId, ids(restored)]).toEqual([name, selected, [1, 2, 3]]);
    }
  });

  test("a broken file does not hide a good one added with it", () => {
    const added = addPackages(NO_PACKAGES, [loading(1), loading(2)]);
    const orders: Array<[string, PackageItem[]]> = [
      ["broken first", [failed(1), ready(2)]],
      ["good first", [ready(2), failed(1)]],
    ];
    for (const [name, results] of orders) {
      expect([name, results.reduce(updatePackage, added).selectedId]).toEqual([name, 2]);
    }
    expect([failed(1), failed(2)].reduce(updatePackage, added).selectedId).not.toBeNull();
    // A broken one the user picked stays on screen.
    const picked = choose(added, { selectedId: 1 });
    expect([ready(2), failed(1)].reduce(updatePackage, picked).selectedId).toBe(1);
  });
});

test("Enter in the empty package filter keeps the current package", () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const cases: Array<[string, { id: number }[], string, number | undefined]> = [
    ["no query", rows, "", 2],
    ["only spaces", rows, "  ", 2],
    ["a query takes the first match", rows.slice(2), "3", 3],
    ["no match", [], "x", undefined],
  ];
  for (const [name, shown, query, id] of cases) {
    expect([name, enterPick(shown, query, 2)]).toEqual([name, id]);
  }
});

test("the compare pair reads both sides, also when the first is gone", () => {
  const read: string[] = [];
  const side = (name: string, value: number | null) => () => {
    read.push(name);
    return value;
  };
  expect(bothSides(side("base", null), side("other", 2))).toBeNull();
  expect(read).toEqual(["base", "other"]);
});
