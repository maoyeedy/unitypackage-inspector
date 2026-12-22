import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildUnityPackage } from "@upi/core/testing";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runCli } from "./cli.js";

interface Captured {
  out: string[];
  err: string[];
}

function capture(): {
  io: { stdout: (line: string) => void; stderr: (line: string) => void };
  captured: Captured;
} {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      stdout: (line) => {
        out.push(line);
      },
      stderr: (line) => {
        err.push(line);
      },
    },
    captured: { out, err },
  };
}

const GUID_A = "11111111111111111111111111111111";
const GUID_B = "22222222222222222222222222222222";
const GUID_C = "33333333333333333333333333333333";

let workDir: string;
let samplePath: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "upi-cli-"));
  samplePath = join(workDir, "sample.unitypackage");
  await writeFile(
    samplePath,
    buildUnityPackage([
      { pathname: "Assets/", guid: GUID_A },
      {
        pathname: "Assets/Scripts/Runner.cs",
        guid: GUID_B,
        asset: new TextEncoder().encode("public class Runner {}\n"),
        meta: `fileFormatVersion: 2\nguid: ${GUID_B}\nMonoImporter:\n  serializedVersion: 2\n`,
      },
      { pathname: "Assets/Plugins/native.dll", guid: GUID_C, asset: new Uint8Array(4096).fill(7) },
    ]),
  );
});

afterAll(async () => {
  await import("node:fs/promises").then((fs) => fs.rm(workDir, { recursive: true, force: true }));
});

describe("upi inspect", () => {
  test("prints a tree by default", async () => {
    const { io, captured } = capture();
    const code = await runCli(["inspect", samplePath], io);
    expect(code).toBe(0);
    const text = captured.out.join("\n");
    expect(text).toContain("Assets/");
    expect(text).toContain("Runner.cs (23 B)");
    expect(text).toContain("native.dll (4 KiB)");
    expect(text).toContain("3 entries: 2 files, 1 directories");
  });

  test("--json prints a machine-readable summary", async () => {
    const { io, captured } = capture();
    const code = await runCli(["inspect", samplePath, "--json"], io);
    expect(code).toBe(0);
    const parsed = JSON.parse(captured.out.join("\n"));
    expect(parsed.file).toBe(samplePath);
    expect(parsed.stats.entries).toBe(3);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[1].pathname).toBe("Assets/Scripts/Runner.cs");
    expect(parsed.entries[1].importer).toBe("MonoImporter");
    expect(parsed.entries[2].importer).toBe("NativeFormatImporter");
  });

  test("fails with exit 1 on a non-package file", async () => {
    const notPackage = join(workDir, "bogus.unitypackage");
    await writeFile(notPackage, new TextEncoder().encode("definitely not a package"));
    const { io, captured } = capture();
    const code = await runCli(["inspect", notPackage], io);
    expect(code).toBe(1);
    expect(captured.err.join("\n")).toContain("NotGzipError");
  });

  test("fails with exit 2 when the file argument is missing", async () => {
    const { io } = capture();
    const code = await runCli(["inspect"], io);
    expect(code).toBe(2);
  });
});

describe("upi general", () => {
  test("no command prints usage with exit 2", async () => {
    const { io, captured } = capture();
    const code = await runCli([], io);
    expect(code).toBe(2);
    expect(captured.err.join("\n")).toContain("Usage:");
  });

  test("unknown command prints usage with exit 2", async () => {
    const { io, captured } = capture();
    const code = await runCli(["frobnicate"], io);
    expect(code).toBe(2);
    expect(captured.err.join("\n")).toContain("Unknown command: frobnicate");
  });

  test("help prints usage with exit 0", async () => {
    const { io, captured } = capture();
    const code = await runCli(["help"], io);
    expect(code).toBe(0);
    expect(captured.out.join("\n")).toContain("Usage:");
  });
});
