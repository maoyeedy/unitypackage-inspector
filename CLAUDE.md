# CLAUDE.md

Shared farm context: [../../CLAUDE.md](../../CLAUDE.md) -- stack contract, gate, upstreams, shared tooling -- and [../../scope.md](../../scope.md) -- member layout and the planning-doc skeleton. This file holds only repo-specific rules.

Unpackage, a `.unitypackage` inspector: fully client-side web page (files never leave the browser), headless CLI (`unpackage`), pure parser core. MIT, public on GitHub as maoyeedy/unpackage (the farm folder is `unitypackage-inspector`), deployed from main to https://maoyeedy.github.io/unpackage/. No npm packages are published, by design. Plans that 2.0.0 does not contain are in [../../docs/roadmap-2.1.md](../../docs/roadmap-2.1.md).

## Architecture

- `packages/core` (`@upi/core`) -- internal layer: isomorphic parser (gzip, tar, Unity package model, meta, tree) and zip writers (`createZip` buffered, `createZipStream` entry-by-entry with data descriptors). Zero runtime dependencies is a hard invariant across all packages; parsers and the zip writers are hand-rolled on purpose. No DOM and no Node-only APIs -- the only Node-only surface is the `@upi/core/testing` subpath (fixture/tar builders, imports `node:zlib`); never import it from frontend code.
- Parse is streaming-first: `scanUnityPackage` makes one pass, keeps small members (pathname, preview, icon, manifest, each capped at 1 MiB; `asset.meta` at 16 MiB) and exposes assets lazily through `readAsset` / `streamAssets`, which re-open the `ByteSource` per pass. The buffered `parseUnityPackage` / `readTar` / `gunzip` remain for small inputs and tests; new surfaces build on the streaming API.
- `packages/backend` (`@upi/backend`) -- headless layer: Node API plus the `unpackage` CLI (`inspect`, `extract`). Imports core only. `inspectFile` returns the streamed index; `extractFile` writes assets chunk-wise -- never reintroduce whole-file reads (`readFile` + `parseUnityPackage`) on this layer.
- `packages/frontend` (`@upi/frontend`) -- the web page: Vite + Svelte 5 (`main.ts` only mounts `src/App.svelte`, which owns the controller state; the package switcher, tree, summary, details, search results and compare views are Svelte components; the tree and compare rows are drawn by the kit's `List`). Imports `@upi/core` directly in the browser; never imports backend. Loads via `scanUnityPackage` over `file.stream()`, counted and cancelable through `loading.ts` (the list and the choice in it are `packages.ts`); the `File` must stay alive because `readAsset` / `streamAssets` re-open it. Modern browsers only (`DecompressionStream`, `file.stream()`); no polyfills by design. Find (`find.ts`) and compare (`compare.ts`) run over the streamed index only -- they never read asset bytes or trigger archive passes. Extract (`extract.ts`) streams to a picked folder through the File System Access API where present; the zip fallback streams through `createZipStream` into Blob parts, so neither path buffers the archive in the JS heap.
- UI design system: the farm's design kit, synced into `packages/frontend/src/kit/` (tokens, `kit.css`, shared Svelte parts, Inter) by `bun scripts/sync-kit.ts unitypackage-inspector` in the farm. Never edit the copies: `bun run lint` checks them against `scripts/sync-kit.json`, and the formatter skips them. `packages/frontend/src/layout.css` holds only placement (pane sizes, drop outline); scoped `<style>` blocks hold the tool's own parts. No restyling of `k-` parts and no `:global` element rules: a kit rule is layered, so any unlayered one beats it. Read `docs/roadmap.md` before planning features -- it holds the locked decisions.

## Commands

- Unit tests: `bun run test` (bun test; the root `tsconfig.json` extends `tsconfig.all.json` and its paths map `@upi/core` to src, so no build is needed).
- `typecheck` builds core and backend first (`bin/unpackage.ts` imports core's `dist`), then checks `tsconfig.core.json` (core src only, no DOM, no tests) and `tsconfig.all.json` (everything else, including all `*.test.ts`), then runs `svelte-check` on the frontend workspace.
- Before handing off: `bun run check` (the farm gate, defined in ../../CLAUDE.md) plus `bun run build`.
- CLI from a checkout (after `bun run build`): `bun run cli -- inspect <file.unitypackage>`.
- This is a Windows dev machine: verify zip output with System32 `tar.exe` (bsdtar); GNU tar cannot read zips.

## Build and layout invariants

- Build order is core -> backend -> frontend (root `bun run build`); backend typechecks against `packages/core/dist/*.d.ts`, so core must build first. Do not reorder.
- `packages/backend/tsconfig.build.json` is the tsc build config; it is deliberately not named `tsconfig.json` so bun test and editors walking up from backend files find the root `tsconfig.json`, whose paths map `@upi/core` to src.
- Svelte 5 on TypeScript 7: root `tsconfig.json` and `tsconfig.all.json` carry the `contentMappers` entry (`@sveltejs/ts-content-mapper`); `bun check -p tsconfig.all.json` runs with `--runExternalCode`; `packages/frontend/src/svelte.d.ts` is the ambient `*.svelte` fallback for `bun lint --type-aware`, which cannot execute mappers -- do not delete it. Do not add a `packages/frontend/tsconfig.json`: it would hijack bun test's `@upi/core` resolution away from the root paths.
- After any failed `tsc` run, delete stray `*.js`, `*.d.ts`, `*.js.map` from `packages/*/src/`: `tsc` emits even when the build fails, and Vite resolves a literal `x.js` in src over `x.ts`, causing stale-code and duplicate-module bugs.
- Generated, gitignored, never hand-edit: `packages/*/dist/`.
- `packages/backend/bin/unpackage.ts` is a hand-written shebang shim run by bun, not build output.
- Keep working-tree sources LF (the synced `.gitattributes` LF pin is farm-managed, see ../../CLAUDE.md): local test runs must read the same bytes as CI checkouts -- CRLF sources once diverged the two.

## Conventions

- Lint/format: `bun lint --no-script` plus `bun fmt --no-script --check` (Biome check parity); style lives in bunfig.toml (printWidth 100, LF) - after adding files run `bun fmt --no-script`.
- Tests are co-located as `src/*.test.ts` (bun test discovers `*.test.ts` only).
- Buffered and streaming parsing share one grouper; `unitypackage.test.ts` pins `scanUnityPackage` against `parseUnityPackage` -- keep that parity and never weaken those assertions to get green.
- Release ritual: bump all four `package.json` versions together, tag `vX.Y.Z`, push, then `gh release create vX.Y.Z`. `.github/workflows/release.yml` runs the gate and attaches `unpackage-vX.Y.Z.zip`, the built page (relative `base: './'`, so it hosts anywhere) with the LICENSE.
