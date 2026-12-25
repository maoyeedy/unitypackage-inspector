import { planExtract, scanUnityPackage } from "@upi/core";
import {
  buildUnityPackage,
  encodeAscii,
  gzip,
  streamFromBytes,
  tarFromChunks,
  writeTarEntry,
} from "@upi/core/testing";
import { expect, test } from "bun:test";
import { zipPackageEntries } from "./zip-entries.js";

test("the zip holds exactly the planned paths, and none that leave the folder", async () => {
  const byte = new Uint8Array([1]);
  const data = buildUnityPackage([
    { pathname: "Assets/" },
    { pathname: "./Assets/ok.txt", asset: byte },
    { pathname: "Assets/../../evil.txt", asset: byte },
    { pathname: "../evil/" },
    { pathname: "ProjectSettings/TagManager.asset", asset: byte },
  ]);
  const source = { open: () => streamFromBytes(data) };
  const index = await scanUnityPackage(source);
  const plan = planExtract(index.entries);
  const names: string[] = [];
  for await (const entry of zipPackageEntries(index, source, plan, {})) {
    names.push(entry.name);
  }
  expect(names).toEqual(["Assets/ok.txt", "Assets.meta", "Assets/ok.txt.meta"]);
  expect([...names].sort()).toEqual([...plan.outputPaths].sort());
  expect(plan.skippedUnsafe).toEqual(["Assets/../../evil.txt", "../evil"]);
});

test("a repeated asset member is one zip entry, with the content of the last", async () => {
  const guid = "a".repeat(32);
  const chunks: Uint8Array[] = [];
  writeTarEntry(chunks, `${guid}/pathname`, encodeAscii("Assets/r.txt"));
  writeTarEntry(chunks, `${guid}/asset`, new Uint8Array([1]));
  writeTarEntry(chunks, `${guid}/asset`, new Uint8Array([2, 2]));
  const data = gzip(tarFromChunks(chunks));
  const source = { open: () => streamFromBytes(data) };
  const index = await scanUnityPackage(source);
  const found: [string, number[]][] = [];
  for await (const entry of zipPackageEntries(index, source, planExtract(index.entries), {})) {
    const bytes: number[] = [];
    for await (const chunk of entry.data) {
      bytes.push(...chunk);
    }
    found.push([entry.name, bytes]);
  }
  expect(found).toEqual([["Assets/r.txt", [2, 2]]]);
});
