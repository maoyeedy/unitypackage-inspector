import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildUnityPackage, type FixtureEntry } from "../../core/dist/testing.js";

// Generates e2e fixtures into packages/frontend/e2e/fixtures. Requires the
// core package to be built first (bun --cwd packages/core run build).

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, "fixtures");
mkdirSync(fixturesDir, { recursive: true });

const runnerCs = Buffer.from(
  "using UnityEngine;\n\npublic class Runner : MonoBehaviour {}\n",
  "utf8",
);
const nativeDll = Buffer.alloc(8192, 0);
for (let i = 0; i < nativeDll.length; i += 1) {
  nativeDll[i] = (i * 7) & 0xff;
}

const sample = buildUnityPackage([
  {
    pathname: "Assets/",
    guid: "d41d8cd98f00b204e9800998ecf8427e",
  },
  {
    pathname: "Assets/Scripts/",
    guid: "11111111111111111111111111111111",
  },
  {
    pathname: "Assets/Scripts/Runner.cs",
    guid: "22222222222222222222222222222222",
    asset: runnerCs,
    meta: "fileFormatVersion: 2\nguid: 22222222222222222222222222222222\nMonoImporter:\n  serializedVersion: 2\n",
  },
  {
    pathname: "Assets/Plugins/native.dll",
    guid: "33333333333333333333333333333333",
    asset: nativeDll,
    preview: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    pathname: "Assets/package.json",
    guid: "44444444444444444444444444444444",
    asset: Buffer.from('{"name":"com.example.sample"}\n', "utf8"),
  },
]);
writeFileSync(join(fixturesDir, "sample.unitypackage"), sample);

const second = buildUnityPackage([
  {
    pathname: "Assets/Only/",
    guid: "55555555555555555555555555555555",
  },
  {
    pathname: "Assets/Only/readme.txt",
    guid: "66666666666666666666666666666666",
    asset: Buffer.from("second package readme\n", "utf8"),
  },
]);
writeFileSync(join(fixturesDir, "second.unitypackage"), second);

// Shares paths with sample: same folders and package.json (unchanged), a
// resized Runner.cs (changed), native.dll dropped (removed), extra.txt new
// (added). The compare view's realistic corpus entry.
const third = buildUnityPackage([
  {
    pathname: "Assets/",
    guid: "d41d8cd98f00b204e9800998ecf8427e",
  },
  {
    pathname: "Assets/Scripts/",
    guid: "11111111111111111111111111111111",
  },
  {
    pathname: "Assets/Scripts/Runner.cs",
    guid: "22222222222222222222222222222222",
    asset: Buffer.concat([runnerCs, Buffer.from("// edited for the third package\n", "utf8")]),
    meta: "fileFormatVersion: 2\nguid: 22222222222222222222222222222222\nMonoImporter:\n  serializedVersion: 2\n",
  },
  {
    pathname: "Assets/package.json",
    guid: "44444444444444444444444444444444",
    asset: Buffer.from('{"name":"com.example.sample"}\n', "utf8"),
  },
  {
    pathname: "Assets/extra.txt",
    guid: "77777777777777777777777777777777",
    asset: Buffer.from("extra file only in the third package\n", "utf8"),
  },
]);
writeFileSync(join(fixturesDir, "third.unitypackage"), third);

// Large multi-folder fixture for lazy tree DOM and filtering checks at scale.
const largeEntries: FixtureEntry[] = [
  { pathname: "Assets/", guid: "00000000000000000000000000000001" },
];
let largeSeq = 2;
const payload = Buffer.from("x\n", "utf8");
for (let f = 0; f < 50; f += 1) {
  const folder = `Assets/Folder_${String(f).padStart(2, "0")}/`;
  largeEntries.push({
    pathname: folder,
    guid: (largeSeq++).toString(16).padStart(32, "0"),
  });
  for (let i = 0; i < 100; i += 1) {
    largeEntries.push({
      pathname: `${folder}item_${String(i).padStart(2, "0")}.txt`,
      guid: (largeSeq++).toString(16).padStart(32, "0"),
      asset: payload,
    });
  }
}
writeFileSync(join(fixturesDir, "large.unitypackage"), buildUnityPackage(largeEntries));

// Paging fixture: over the lazy threshold, with folders wider than one
// direct-child page, so the Show more flow is exercisable end to end.
const pagingEntries: FixtureEntry[] = [
  { pathname: "Assets/", guid: "00000000000000000000000000000001" },
];
let pagingSeq = 2;
for (let f = 0; f < 3; f += 1) {
  const folder = `Assets/Folder_${String(f).padStart(2, "0")}/`;
  pagingEntries.push({
    pathname: folder,
    guid: (pagingSeq++).toString(16).padStart(32, "0"),
  });
  for (let i = 0; i < 205; i += 1) {
    pagingEntries.push({
      pathname: `${folder}item_${String(i).padStart(3, "0")}.txt`,
      guid: (pagingSeq++).toString(16).padStart(32, "0"),
      asset: payload,
    });
  }
}
writeFileSync(join(fixturesDir, "paging.unitypackage"), buildUnityPackage(pagingEntries));

writeFileSync(join(fixturesDir, "not-a-package.txt"), "definitely not a package");

console.log(`e2e fixtures written to ${fixturesDir}`);
