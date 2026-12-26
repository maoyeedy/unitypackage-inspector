# Unpackage

See what's inside a .unitypackage before you import it.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![The page with a package open: the file tree on the left, a model's preview and .meta on the right](docs/images/unpackage.png)

## Start

Open <https://maoyeedy.github.io/unpackage/> and drop your `.unitypackage` files on the window. There is nothing to
install.

Each [release](https://github.com/maoyeedy/unpackage/releases) also has the page as a ZIP for a PC without internet or
an intranet. Unzip it and serve the folder with any web server; opening `index.html` from disk does not work.

## What it does

- Shows a package as a file tree. Pick a file to see its path, GUID, importer, `.meta` text and preview image.
- Finds files by path or `.meta` text, in one package or across all the packages you loaded.
- Compares two packages and lists the added, removed and changed files.
- Takes several files or a whole folder at once, and lists the same content only once. A file that does not open is
  not listed; the page says which and why.
- Removing a package from the list can be undone until you add more. Ctrl+Z does the same as
  the Undo button; while the package list is open, it goes back one removal at a time.
- Saves one file, the whole package as a ZIP with `.meta` files, or (in Chrome and Edge) the whole package straight to
  a folder.
- Comes with a command line version for scripts.

## Options

The command line runs from a checkout (see Development): `bun run cli -- <command>`.

| Command or option                       | What it does                                                               |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `unpackage inspect <file.unitypackage>` | Print the contents as a tree with stats                                    |
| `--json`                                | `inspect`: print a machine-readable summary instead                        |
| `unpackage extract <file.unitypackage>` | Write the contents to a folder, with `.meta` files                         |
| `--out`, `-o <dir>`                     | `extract`: target folder (default: beside the package, named after it)     |
| `--no-meta`                             | `extract`: skip the `.meta` files                                          |
| `--project-settings`                    | `extract`: also write ProjectSettings files                                |
| `--overwrite`                           | `extract`: replace files that already exist; without it nothing is written |
| `unpackage help`, `--help`, `-h`        | Print the usage                                                            |

## Good to know

- Your files stay on your PC. The page reads them in the browser: no upload, no telemetry.
- It needs a current desktop browser.
- Saving and extracting leave out project settings unless you include them, and always leave out
  `ProjectSettings/ProjectVersion.txt`.
- When two entries have the same path (ignoring letter case), the last one is written and the others are reported.
- Unsafe paths and names your system cannot store are skipped and reported. A `.meta` with an invalid GUID is left out.
- Extracting to a folder asks before it replaces files. If you cancel while it writes, the page says how many files
  were already written.
- The signature of a signed package is not checked.
- Exit codes: `0` done; `1` the package could not be read, files already exist, or something had to be skipped; `2`
  wrong usage.

## Development

Needs Bun 1.5 and Node 24 or newer.

```sh
bun install
bun run dev      # the page, on a local dev server
bun run build    # the page in packages/frontend/dist, and the command line
bun run check    # types, lint, format and tests
```

After `bun run build`:

```sh
bun run cli -- inspect path/to/package.unitypackage
bun run cli -- extract path/to/package.unitypackage -o out/
```

More: [how Unity imports a package](docs/unity-package-import-reference.md).

## License

Open source under [MIT](LICENSE). Inspired by [package-extractor](https://github.com/peraperavrc/package-extractor) by peraperavrc. Not affiliated with Unity Technologies.
