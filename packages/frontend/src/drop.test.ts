import { expect, test } from "bun:test";
import { droppedFiles, type DropEntry } from "./drop.js";

const file = (name: string): DropEntry => ({
  isDirectory: false,
  name,
  file: (done) => done(new File([], name)),
});

/** A folder that hands out its children in batches of two, as Chrome does in hundreds. */
const folder = (name: string, ...children: DropEntry[]): DropEntry => ({
  isDirectory: true,
  name,
  createReader: () => {
    let at = 0;
    return { readEntries: (done) => done(children.slice(at, (at += 2))) };
  },
});

test("a dropped folder gives its packages, and a dropped file is taken as it is", async () => {
  const cases: Array<[string, DropEntry[], string[], number]> = [
    ["a file that is no package", [file("image.png")], ["image.png"], 0],
    [
      "a folder with packages at two depths",
      [
        folder(
          "f",
          file("a.unitypackage"),
          file("notes.txt"),
          folder("sub", file("B.UnityPackage")),
          file("c.unitypackage"),
        ),
      ],
      ["a.unitypackage", "B.UnityPackage", "c.unitypackage"],
      0,
    ],
    ["a folder without packages", [folder("f", file("notes.txt"))], [], 1],
    [
      "a folder without packages beside a file",
      [folder("f"), file("a.unitypackage")],
      ["a.unitypackage"],
      1,
    ],
  ];
  for (const [name, entries, names, emptyFolders] of cases) {
    const result = await droppedFiles(entries);
    expect([name, result.files.map((each) => each.name), result.emptyFolders]).toEqual([
      name,
      names,
      emptyFolders,
    ]);
  }
});
