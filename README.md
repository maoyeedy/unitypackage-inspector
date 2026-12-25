# unitypackage-inspector

Drag-and-drop inspector for Unity `.unitypackage` files, parsed entirely in
your browser or from the CLI. Packages never leave your machine: no upload, no
telemetry.

[![CI](https://github.com/maoyeedy/unitypackage-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/maoyeedy/unitypackage-inspector/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Live page: <https://maoyeedy.github.io/unitypackage-inspector/>

## What it does

- Drop any number of `.unitypackage` files on the page (or pick files or a
  whole folder with the pickers). Everything is parsed client-side with the
  browser's native `DecompressionStream` and a built-in tar reader, streamed
  end to end so multi-GB packages never buffer whole-file: zero runtime
  dependencies, zero uploads.
- Explorer layout: the left pane lists loaded packages with stats, the right
  pane shows the selected package as a file tree. Browse per-file metadata
  (GUID, importer, meta text, preview image), save any embedded file, or
  save the whole package as a `.zip` with Unity-style `.meta` sidecars.
- Find: a search bar over the tree that matches pathname and meta text
  directly on the streamed index (never asset bytes, never an archive
  pass). Filter the selected package's tree, or switch the scope to every
  loaded package and sort the flat results table by package, path, type,
  size or importer.
- Compare: diff any two loaded packages on their indexes - added, removed
  and changed pathnames, with per-side sizes and one-click entry details.
  File contents are compared by hash, taken while the package is read.
- Extract to folder: where the browser has the File System Access API,
  assets stream straight to a picked directory with Unity-style `.meta`
  sidecars - no in-memory zip, no size ceiling. Everywhere else the zip
  download remains, itself streamed entry by entry into Blob parts.
- Unparseable files stay in the list with their error, so batch-drops are
  honest about what failed.
- CLI for scripts and CI: `upi inspect pkg.unitypackage` (tree and stats;
  `--json` for tooling) and `upi extract pkg.unitypackage -o out/` (writes
  assets with Unity-style `.meta` sidecars). Both stream from disk, so
  package size does not scale memory. `extract` stops before it would
  replace a file, unless you pass `--overwrite`.
- Safe extraction, in the page and the CLI: project settings are left out
  unless you include them, and a `.meta` with an invalid GUID is left out so
  Unity can still import its file. `ProjectSettings/ProjectVersion.txt` is
  always left out, as in Unity. Where two entries take one path (letter case
  ignored), the last one is written and the others are reported. Files outside
  Assets, Packages and ProjectSettings are written with a warning. Unsafe
  paths, paths the target cannot store and files whose `.meta` is too large to
  read are skipped and reported, and the CLI then exits 1. The page lists the
  files it would replace and asks first.

## Architecture

Monorepo with three decoupled layers:

| Package             | Layer    | Role                                                                                                                                                         |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`     | internal | Pure isomorphic parsing: gzip, tar, Unity package model, metadata, tree. No DOM, no Node-only APIs, no dependencies.                                         |
| `packages/backend`  | backend  | Headless Node surface: programmatic API plus the `upi` CLI (`inspect`, `extract`). Consumes core.                                                            |
| `packages/frontend` | frontend | The web page. Vite + Svelte 5 + TypeScript, zero runtime dependencies; Unity Editor-flavored dark-only design system. Consumes core directly in the browser. |

There is no published npm package by design; the CLI is used from a
checkout.

## Development

Node >= 24 and Bun 1.5+.

```sh
bun install
bun run test          # bun test (root tsconfig paths map @upi/core to src)
bun run lint          # bun lint + bun fmt --check
bun run typecheck     # bun check across packages
bun run build         # core + backend (tsc), frontend (vite)
bun run dev           # vite dev server for the page
```

Use the CLI from a checkout after `bun run build`:

```sh
bun packages/backend/bin/upi.ts inspect path/to/package.unitypackage --json
bun packages/backend/bin/upi.ts extract path/to/package.unitypackage -o out/
```

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) for the direction of record -
streaming parse, the styling pass, find, compare and direct-to-disk
extract have landed. v0.4.0 is cut once the manual UX tuning pass
settles, Hardening (large packages end to end) follows, and the HTTP API
and packing start only when demand picks them.

## License

MIT - see [LICENSE](LICENSE).
