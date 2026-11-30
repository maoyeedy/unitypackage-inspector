import { parseArgs } from "node:util";
import type { UnityPackage, UnityPackageEntry } from "@upi/core";
import { extractPackage, inspectFile } from "./index.js";

export interface CliIo {
  stdout(line: string): void;
  stderr(line: string): void;
}

const defaultIo: CliIo = {
  stdout: (line) => {
    console.log(line);
  },
  stderr: (line) => {
    console.error(line);
  },
};

const USAGE = `unitypackage-inspector CLI

Usage:
  upi inspect <file.unitypackage> [--json]
  upi extract <file.unitypackage> [--out <dir>] [--no-meta]
  upi help

Commands:
  inspect   Print the package contents as a tree with stats.
            --json  Print a machine-readable summary instead.
  extract   Write the package contents to a directory, with Unity-style
            .meta sidecar files.
            --out, -o <dir>  Target directory (default: beside the package,
                             named after it without the extension).
            --no-meta       Skip .meta sidecar files.
`;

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

function entrySummary(entry: UnityPackageEntry) {
  return {
    guid: entry.guid,
    pathname: entry.pathname,
    type: entry.isDirectory ? "directory" : "file",
    size: entry.size,
    importer: entry.metaInfo?.importer ?? null,
    hasPreview: entry.preview !== undefined,
  };
}

function packageSummary(pkg: UnityPackage, file: string) {
  const summary: Record<string, unknown> = {
    file,
    stats: pkg.stats,
    entries: pkg.entries.map(entrySummary),
  };
  if (pkg.packageManagerManifest !== undefined) {
    const text = new TextDecoder().decode(pkg.packageManagerManifest);
    try {
      summary.packageManagerManifest = JSON.parse(text);
    } catch {
      summary.packageManagerManifestRaw = text;
    }
  }
  return summary;
}

function printTree(pkg: UnityPackage, io: CliIo): void {
  const lines: string[] = [];
  const walk = (node: UnityPackage["tree"], depth: number): void => {
    for (const child of node.children ?? []) {
      if (child.type === "dir") {
        lines.push(`${"  ".repeat(depth)}${child.name}/`);
        walk(child, depth + 1);
      } else {
        const size = formatBytes(child.entry?.size ?? 0);
        lines.push(`${"  ".repeat(depth)}${child.name} (${size})`);
      }
    }
  };
  walk(pkg.tree, 0);
  for (const line of lines) {
    io.stdout(line);
  }
}

async function inspectCommand(args: string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: { json: { type: "boolean" } },
  });
  const file = positionals[0];
  if (file === undefined) {
    io.stderr("inspect: missing <file> argument");
    io.stderr(USAGE);
    return 2;
  }
  const pkg = await inspectFile(file);
  if (values.json === true) {
    io.stdout(JSON.stringify(packageSummary(pkg, file), null, 2));
    return 0;
  }
  const stats = pkg.stats;
  io.stdout(
    `${file} - ${formatBytes(stats.inputBytes)} gzipped, ${formatBytes(stats.decompressedBytes)} decompressed`,
  );
  io.stdout(
    `${stats.entries} entries: ${stats.files} files, ${stats.directories} directories - ${formatBytes(stats.totalAssetBytes)} of assets`,
  );
  printTree(pkg, io);
  if (pkg.packageManagerManifest !== undefined) {
    io.stdout("note: contains an embedded Package Manager manifest");
  }
  if (stats.skippedTarEntries > 0) {
    io.stdout(
      `note: ${stats.skippedTarEntries} tar entries outside the package layout were skipped`,
    );
  }
  if (stats.duplicatePathnames > 0) {
    io.stdout(`note: ${stats.duplicatePathnames} duplicated pathnames kept as separate entries`);
  }
  if (stats.nonStandardGuids > 0) {
    io.stdout(`note: ${stats.nonStandardGuids} entries use non-standard (non-32-hex) GUID names`);
  }
  return 0;
}

async function extractCommand(args: string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      "no-meta": { type: "boolean" },
    },
  });
  const file = positionals[0];
  if (file === undefined) {
    io.stderr("extract: missing <file> argument");
    io.stderr(USAGE);
    return 2;
  }
  const out =
    values.out ??
    (file.endsWith(".unitypackage") ? file.replace(/\.unitypackage$/i, "") : `${file}.extracted`);
  const pkg = await inspectFile(file);
  const result = await extractPackage(pkg, out, { writeMeta: values["no-meta"] !== true });
  io.stdout(
    `Extracted ${result.filesWritten} files (${formatBytes(result.bytesWritten)}) and ${result.directoriesCreated} directories to ${result.root}`,
  );
  if (result.metaFilesWritten > 0) {
    io.stdout(`Wrote ${result.metaFilesWritten} .meta sidecar files`);
  }
  for (const pathname of result.skippedUnsafe) {
    io.stderr(`warning: skipped unsafe path "${pathname}"`);
  }
  return 0;
}

export async function runCli(argv: string[], io: CliIo = defaultIo): Promise<number> {
  const command = argv[0];
  try {
    if (command === "inspect") {
      return await inspectCommand(argv.slice(1), io);
    }
    if (command === "extract") {
      return await extractCommand(argv.slice(1), io);
    }
    if (command === "help" || command === "--help" || command === "-h") {
      io.stdout(USAGE);
      return 0;
    }
    if (command === undefined) {
      io.stderr(USAGE);
      return 2;
    }
    io.stderr(`Unknown command: ${command}`);
    io.stderr(USAGE);
    return 2;
  } catch (error) {
    io.stderr(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    return 1;
  }
}
