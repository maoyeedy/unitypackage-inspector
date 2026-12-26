import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import {
  addPackages,
  bothSides,
  choose,
  comparePair,
  contentKey,
  enterPick,
  currentPackage,
  failPackage,
  forgetRemoved,
  bringBack,
  keyTakes,
  type Removal,
  intake,
  NO_PACKAGES,
  removePackage,
  splitRepeats,
  restorePackage,
  updatePackage,
  type LoadingPackage,
  type PackageItem,
  type PackagesState,
  type ReadyPackage,
} from "./packages.js";

const file = new Blob();
const loading = (id: number): LoadingPackage => ({
  id,
  fileName: `${id}`,
  file,
  status: "loading",
});
// The list never looks inside a read package.
const ready = (id: number) =>
  ({ id, fileName: `${id}`, file, status: "ready" }) as unknown as ReadyPackage;
const ids = (state: PackagesState) => state.items.map((item) => item.id);

describe("package list", () => {
  test("a failed load leaves the list, and a loading one shows no other package's data", () => {
    const first = addPackages(NO_PACKAGES, [ready(1), loading(2)]);
    const second = choose(first, { selectedId: 2 });
    expect(currentPackage(second)).toBeNull();
    expect(currentPackage(failPackage(second, 2))?.id).toBe(1);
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
    ];
    for (const [name, item, selected] of cases) {
      const state = addPackages(addPackages(NO_PACKAGES, [item]), [loading(2)]);
      expect([name, state.selectedId]).toEqual([name, selected]);
    }
  });

  test("compare takes read packages only", () => {
    const state = addPackages(NO_PACKAGES, [loading(1), ready(2), loading(3), ready(4)]);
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
    const good = (state: PackagesState) => updatePackage(state, ready(2));
    const bad = (state: PackagesState) => failPackage(state, 1);
    for (const state of [good(bad(added)), bad(good(added))]) {
      expect([ids(state), state.selectedId]).toEqual([[2], 2]);
    }
    expect(failPackage(failPackage(added, 1), 2).selectedId).toBeNull();
  });

  test("removed packages come back at their places in any order", () => {
    const start = choose(addPackages(NO_PACKAGES, [ready(1), ready(2), ready(3)]), {
      selectedId: 2,
    });
    const cases: Array<[string, number[], number[], number]> = [
      ["last removed first", [1, 2, 3], [3, 2, 1], 2],
      ["first removed first", [1, 2, 3], [1, 2, 3], 2],
      ["the selected one removed first, undone last", [2, 1], [1, 2], 2],
    ];
    for (const [name, removed, restored, selected] of cases) {
      let state = start;
      const removals = new Map(
        removed.map((id) => {
          const result = removePackage(state, id);
          if (result === null) throw new Error("not removed");
          state = result.state;
          return [id, result.removal] as const;
        }),
      );
      for (const id of restored) {
        state = restorePackage(state, removals.get(id)!, 2);
        expect([name, ids(state)]).toEqual([name, ids(state).toSorted()]);
        expect([name, state.items.some((item) => item.id === state.selectedId)]).toEqual([
          name,
          true,
        ]);
      }
      expect([name, ids(state), state.selectedId]).toEqual([name, [1, 2, 3], selected]);
    }
  });

  test("a removed package that is added again is no longer on the undo list", async () => {
    const gzip = (byte: number) =>
      new Blob([new Uint8Array([0x1f, 0x8b, byte, 0, 0, 0, 0, 0, 0, 0, 0])]);
    const removals = await Promise.all(
      [1, 2].map(async (id) => {
        const item = { ...ready(id), file: gzip(id), key: await contentKey(gzip(id)) };
        const result = removePackage(addPackages(NO_PACKAGES, [item]), id);
        if (result === null) throw new Error("not removed");
        return result.removal;
      }),
    );
    // Both keys are the same: only the content tells the two apart.
    const added = { file: gzip(1), key: await contentKey(gzip(1)) };
    const left = await forgetRemoved(removals, added);
    expect(left.map((removal) => removal.item.id)).toEqual([2]);
  });

  test("Ctrl+Z brings back the set a button offers, and ends on the same selection", () => {
    type Step = number | "all" | "failed load" | { undo: number };
    // [case, selected first, sequence, first open row or null when closed, listed, selected]
    const cases: Array<[string, number, Step[], number | null, number[], number]> = [
      ["removed one by one", 1, [1, 2, 3, 4], null, [1, 2, 3, 4], 1],
      ["one removed, then Remove All", 3, [1, "all"], null, [1, 2, 3, 4], 3],
      ["the package list open: the newest row", 1, [1, 2], 0, [2, 3, 4], 3],
      ["the list open, its rows all undone", 1, [1, 2, { undo: 2 }], 1, [1, 2, 3, 4], 1],
      ["a row's Undo, then the key", 1, [1, 2, { undo: 1 }], 0, [1, 2, 3, 4], 1],
      [
        "a file that failed, added after Remove All",
        3,
        ["all", "failed load"],
        null,
        [1, 2, 3, 4],
        3,
      ],
    ];
    for (const [name, first, steps, rowsFrom, listed, selected] of cases) {
      let state = choose(addPackages(NO_PACKAGES, [1, 2, 3, 4].map(ready)), { selectedId: first });
      let removals: Removal[] = [];
      const remove = (id: number) => {
        const result = removePackage(state, id);
        if (result === null) throw new Error("not removed");
        state = result.state;
        removals.push(result.removal);
      };
      for (const step of steps) {
        if (typeof step === "number") remove(step);
        else if (step === "all") for (const id of ids(state)) remove(id);
        else if (step === "failed load") state = failPackage(addPackages(state, [loading(5)]), 5);
        else {
          state = bringBack(
            state,
            removals.filter((each) => each.item.id === step.undo),
            first,
          );
          removals = removals.filter((each) => each.item.id !== step.undo);
        }
      }
      state = bringBack(state, keyTakes(removals, rowsFrom), first);
      expect([name, ids(state), state.selectedId]).toEqual([name, listed, selected]);
    }
  });
});

test("a file is dropped as a repeat only when a loaded package has its whole content", async () => {
  const pack = (pathname: string) =>
    buildUnityPackage([{ pathname, guid: "a".repeat(32), asset: new Uint8Array([1]) }]);
  const bytes = pack("Assets/a.txt");
  // Zero padding is accepted, so two padded packages of one size share their last 8 bytes.
  const padded = (data: Uint8Array) => {
    const out = new Uint8Array(8192);
    out.set(data);
    return new Blob([out]);
  };
  const good = new Blob([bytes as BlobPart]);
  // The same size and ending as the good one.
  const damaged = new Blob([bytes.map((byte, i) => (i === 20 ? byte ^ 0xff : byte))]);
  const other = new Blob([pack("Assets/b.txt") as BlobPart]);
  type Drop = [Blob, "loads" | "fails"];
  const cases: Array<[string, Drop[], Drop[], number, number]> = [
    ["a copy of a listed package", [[good, "loads"]], [[new File([good], "copy"), "loads"]], 1, 1],
    ["other content", [[good, "loads"]], [[other, "loads"]], 2, 0],
    [
      "damaged, then good",
      [],
      [
        [damaged, "fails"],
        [good, "loads"],
      ],
      1,
      0,
    ],
    [
      "good, then damaged",
      [],
      [
        [good, "loads"],
        [damaged, "fails"],
      ],
      1,
      0,
    ],
    [
      "two padded packages",
      [],
      [
        [padded(bytes), "loads"],
        [padded(pack("Assets/b.txt")), "loads"],
      ],
      2,
      0,
    ],
    [
      "a padded one beside a listed one",
      [[padded(bytes), "loads"]],
      [[padded(pack("Assets/b.txt")), "loads"]],
      2,
      0,
    ],
    [
      "three equal files",
      [],
      [
        [good, "loads"],
        [good, "loads"],
        [good, "loads"],
      ],
      1,
      2,
    ],
    [
      "two equal damaged files",
      [],
      [
        [damaged, "fails"],
        [damaged, "fails"],
      ],
      0,
      0,
    ],
    ["a removed or failed file, which is not in the list", [], [[good, "loads"]], 1, 0],
  ];
  for (const [name, listed, dropped, inList, repeats] of cases) {
    let state = NO_PACKAGES;
    let next = 1;
    let found = 0;
    const settle = intake(
      () => state,
      (changed) => (state = changed),
    );
    for (const batch of [listed, dropped]) {
      const files = await Promise.all(
        batch.map(async ([blob]) => ({
          ...loading(next++),
          file: blob,
          key: await contentKey(blob),
        })),
      );
      const split = await splitRepeats(state, files);
      found += split.repeats.length;
      state = addPackages(state, split.added);
      await Promise.all(
        split.added.map(async (item) => {
          if (batch[files.indexOf(item)]![1] === "fails") state = failPackage(state, item.id);
          else if (
            (await settle({ ...ready(item.id), file: item.file, key: item.key })) !== undefined
          )
            found += 1;
        }),
      );
    }
    expect([name, state.items.length, found]).toEqual([name, inList, repeats]);
    expect([name, state.items.every((item) => item.status === "ready")]).toEqual([name, true]);
    expect([
      name,
      state.items.length === 0 || state.items.some((item) => item.id === state.selectedId),
    ]).toEqual([name, true]);
  }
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
