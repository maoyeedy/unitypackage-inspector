import { parseArgs } from "node:util";
import type { UnityPackageIndex, UnityPackageIndexEntry } from "@upi/core";
import { ExistingFilesError, extractFile, type ExtractResult, inspectFile } from "./index.js";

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

const USAGE = `unpackage CLI

Usage:
  unpackage inspect <file.unitypackage> [--json]
  unpackage extract <file.unitypackage> [--out <dir>] [--no-meta]
              [--project-settings] [--overwrite]
  unpackage help

Commands:
  inspect   Print the package contents as a tree with stats.
            --json  Print a machine-readable summary instead.
  extract   Write the package contents to a directory, with Unity-style
            .meta sidecar files.
            --out, -o <dir>  Target directory (default: beside the package,
                             named after it without the extension).
            --no-meta       Skip .meta sidecar files.
            --project-settings
                            Also write ProjectSettings files. They replace the
                            settings of the project you extract into.
                            ProjectVersion.txt is always left out.
            --overwrite     Replace files that already exist. Without it,
                            extract stops before writing anything.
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

/** Spell out control characters, so that names from a package cannot clear or
 * rewrite the terminal. The \u form stays valid inside JSON strings. */
function printable(text: string): string {
  return text.replace(
    /(?![\n])\p{Cc}/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function entrySummary(entry: UnityPackageIndexEntry) {
  return {
    guid: entry.guid,
    pathname: entry.pathname,
    type: entry.isDirectory ? "directory" : "file",
    size: entry.size,
    importer: entry.metaInfo?.importer ?? null,
    hasPreview: entry.preview !== undefined,
  };
}

function packageSummary(pkg: UnityPackageIndex, file: string) {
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

function printTree(pkg: UnityPackageIndex, io: CliIo): void {
  const lines: string[] = [];
  const walk = (node: UnityPackageIndex["tree"], depth: number): void => {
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
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    io.stderr(
      file === undefined
        ? "inspect: missing <file> argument"
        : `inspect: unexpected argument "${extra[0]}"`,
    );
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
    `${file} - ${formatBytes(stats.inputBytes ?? 0)} gzipped, ${formatBytes(stats.decompressedBytes)} decompressed`,
  );
  io.stdout(
    `${stats.entries} entries: ${stats.files} files, ${stats.directories} directories - ${formatBytes(stats.totalAssetBytes)} of assets`,
  );
  printTree(pkg, io);
  if (pkg.packageManagerManifest !== undefined) {
    io.stdout("note: contains an embedded Package Manager manifest");
  }
  const droppedMetas = pkg.entries.filter((entry) => entry.droppedMetaSize !== undefined);
  for (const entry of droppedMetas) {
    io.stdout(`note: the .meta of "${entry.pathname}" is too large and was not read`);
  }
  const outsideLayout = stats.skippedTarEntries - droppedMetas.length;
  if (outsideLayout > 0) {
    io.stdout(`note: ${outsideLayout} tar entries outside the package layout were skipped`);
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
      "project-settings": { type: "boolean" },
      overwrite: { type: "boolean" },
    },
  });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    io.stderr(
      file === undefined
        ? "extract: missing <file> argument"
        : `extract: unexpected argument "${extra[0]}"`,
    );
    io.stderr(USAGE);
    return 2;
  }
  const out =
    values.out ??
    (/\.unitypackage$/i.test(file) ? file.replace(/\.unitypackage$/i, "") : `${file}.extracted`);
  let result: ExtractResult;
  try {
    result = await extractFile(file, out, {
      writeMeta: values["no-meta"] !== true,
      includeProjectSettings: values["project-settings"] === true,
      overwrite: values.overwrite === true,
    });
  } catch (error) {
    if (!(error instanceof ExistingFilesError)) {
      throw error;
    }
    io.stderr(`extract: ${error.message} Pass --overwrite to replace them:`);
    for (const path of error.paths) {
      io.stderr(`  ${path}`);
    }
    return 1;
  }
  io.stdout(
    `Extracted ${result.filesWritten} files (${formatBytes(result.bytesWritten)}) and ${result.directoriesCreated} directories to ${result.root}`,
  );
  if (result.metaFilesWritten > 0) {
    io.stdout(`Wrote ${result.metaFilesWritten} .meta sidecar files`);
  }
  for (const pathname of result.skippedUnsafe) {
    io.stderr(`warning: skipped unsafe path "${pathname}"`);
  }
  for (const pathname of result.skippedUnstorable) {
    io.stderr(
      `warning: skipped "${pathname}": this system cannot store that name, or it is also a folder in the package`,
    );
  }
  for (const pathname of result.skippedReplaced) {
    io.stderr(
      `warning: "${pathname}" was not written: a later entry in the package has the same path`,
    );
  }
  for (const pathname of result.oversizedMetas) {
    io.stderr(
      `warning: skipped "${pathname}": its .meta is too large to read, and without it Unity would give the file a new GUID`,
    );
  }
  for (const pathname of result.skippedMetas) {
    io.stderr(
      `warning: left out "${pathname}.meta": its GUID is invalid, so Unity would ignore the file`,
    );
  }
  if (result.skippedProjectSettings.length > 0) {
    io.stderr("note: left out project settings; pass --project-settings to write them:");
    for (const pathname of result.skippedProjectSettings) {
      io.stderr(`  ${pathname}`);
    }
  }
  for (const pathname of result.skippedEditorVersion) {
    io.stderr(`note: left out "${pathname}": it would change the project's Editor version`);
  }
  for (const pathname of result.outsideProject) {
    io.stderr(`warning: wrote "${pathname}" outside Assets, Packages and ProjectSettings`);
  }
  // An incomplete extraction is a failure for scripts.
  const incomplete = [result.skippedUnsafe, result.skippedUnstorable, result.oversizedMetas];
  return incomplete.some((paths) => paths.length > 0) ? 1 : 0;
}

export async function runCli(argv: string[], sink: CliIo = defaultIo): Promise<number> {
  const command = argv[0];
  const io: CliIo = {
    stdout: (line) => {
      sink.stdout(line === USAGE ? line : printable(line));
    },
    stderr: (line) => {
      sink.stderr(line === USAGE ? line : printable(line));
    },
  };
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
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (code.startsWith("ERR_PARSE_ARGS_")) {
      io.stderr(USAGE);
      return 2;
    }
    return 1;
  }
}
