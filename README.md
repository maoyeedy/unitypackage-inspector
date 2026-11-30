# unitypackage-inspector

Drag-and-drop inspector for Unity `.unitypackage` files, parsed entirely in
your browser or from the CLI. Packages never leave your machine: no upload, no
telemetry.

[![CI](https://github.com/maoyeedy/unitypackage-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/maoyeedy/unitypackage-inspector/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Live page: <https://maoyeedy.github.io/unitypackage-inspector/>

## What it does

- Drop one `.unitypackage` on the page (or pick it with the file input). The
  archive is parsed client-side with the browser's native
  `DecompressionStream` and a built-in tar reader: zero runtime dependencies,
  zero uploads.
- Browse the package as a file tree; open any file to see its GUID, importer,
  meta text, size and preview image; save any embedded file to disk.
- CLI for scripts and CI: `upi inspect pkg.unitypackage` (tree and stats;
  `--json` for tooling) and `upi extract pkg.unitypackage -o out/` (writes
  assets with Unity-style `.meta` sidecars).

## Architecture

Monorepo with three decoupled layers:

| Package             | Layer    | Role                                                                                                                                                                 |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`     | internal | Pure isomorphic parsing: gzip, tar, Unity package model, metadata, tree. No DOM, no Node-only APIs, no dependencies.                                                 |
| `packages/backend`  | backend  | Headless Node surface: programmatic API plus the `upi` CLI (`inspect`, `extract`). Consumes core.                                                                    |
| `packages/frontend` | frontend | The web page. Vite + TypeScript, vanilla DOM, zero runtime dependencies, and deliberately zero CSS in v0.1 (see the roadmap). Consumes core directly in the browser. |

There is no published npm package by design; the CLI is used from a
checkout.

## Development

Node >= 24, npm workspaces.

```sh
npm install
npm test          # vitest
npm run lint      # biome check
npm run typecheck # tsc across packages
npm run build     # core + backend (tsc), frontend (vite)
npm run dev       # vite dev server for the page
```

Use the CLI from a checkout after `npm run build`:

```sh
node packages/backend/bin/upi.js inspect path/to/package.unitypackage --json
node packages/backend/bin/upi.js extract path/to/package.unitypackage -o out/
```

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) for the full-suite explorer direction
(multi-package browsing, styling pass, extract-all) and more.

## License

MIT - see [LICENSE](LICENSE).
