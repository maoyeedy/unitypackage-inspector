# CLAUDE.md

Shared farm context: [../../CLAUDE.md](../../CLAUDE.md) -- stack contract, gate, upstreams, shared tooling. This file holds only repo-specific rules.

Unity `.unitypackage` inspector: fully client-side web page (files never leave the browser), headless CLI, pure parser core. MIT, public on GitHub, deployed to Pages from main. No npm packages are published, by design.

## Architecture

- `packages/core` (`@upi/core`) -- internal layer: isomorphic parser (gzip, tar, Unity package model, meta, tree) and zip writers (`createZip` buffered, `createZipStream` entry-by-entry with data descriptors). Zero runtime dependencies is a hard invariant across all packages; parsers and the zip writers are hand-rolled on purpose. No DOM and no Node-only APIs -- the only Node-only surface is the `@upi/core/testing` subpath (fixture/tar builders, imports `node:zlib`); never import it from frontend code.
- Parse is streaming-first: `scanUnityPackage` makes one pass, keeps small members (pathname, meta, preview, icon, manifest, each capped at 1 MiB) and exposes assets lazily through `readAsset` / `streamAssets`, which re-open the `ByteSource` per pass. The buffered `parseUnityPackage` / `readTar` / `gunzip` remain for small inputs and tests; new surfaces build on the streaming API.
- `packages/backend` (`@upi/backend`) -- headless layer: Node API plus the `upi` CLI (`inspect`, `extract`). Imports core only. `inspectFile` returns the streamed index; `extractFile` writes assets chunk-wise -- never reintroduce whole-file reads (`readFile` + `parseUnityPackage`) on this layer.
- `packages/frontend` (`@upi/frontend`) -- the web page: Vite + Svelte 5 (migration complete on `feat/svelte-5-ui`: `main.ts` only mounts `src/App.svelte`, which owns the controller state; every pane -- package list, tree, summary, details, search results, compare -- is a Svelte component, and the old `render.ts` string builders are retired). Imports `@upi/core` directly in the browser; never imports backend. Loads via `scanUnityPackage` over `file.stream()`; the `File` must stay alive because `readAsset` / `streamAssets` re-open it. Modern browsers only (`DecompressionStream`, `file.stream()`); no polyfills by design. Find (`find.ts`) and compare (`compare.ts`) run over the streamed index only -- they never read asset bytes or trigger archive passes. Extract (`extract.ts`) streams to a picked folder through the File System Access API where present; the zip fallback streams through `createZipStream` into Blob parts, so neither path buffers the archive in the JS heap.
- UI follows the design system in `docs/design.md`: `packages/frontend/src/tokens.css` owns the design tokens (the design-contract test reads them from there); component skin lives in the scoped `<style>` blocks of the pane components, with the shared element primitives (buttons, tables, focus, scrollbars, `.pane-line`/`.pane-empty`) in `App.svelte`'s `:global()` layer; `packages/frontend/src/layout.css` stays layout-only (grid, overflow, breakpoints). The theme resolves before first paint via the inline script in `index.html` -- keep it ahead of the stylesheet links; the header toggle persists under localStorage key `upi-theme`. Read `docs/roadmap.md` before planning features -- it is the direction of record.

## Commands

- Unit tests: `bun run test` (bun test; the root `tsconfig.json` extends `tsconfig.all.json` and its paths map `@upi/core` to src, so no build is needed). `bun run bench` runs the perf budget file `packages/frontend/src/perf.budget.ts` directly.
- E2E (Playwright, chromium + firefox + webkit): one-time `npx playwright install chromium firefox webkit` per machine, then `bun run test:e2e` (builds core, generates fixtures, serves the built page on 4173).
- `typecheck` builds core and backend first (`bin/upi.ts` and `e2e/fixture.gen.ts` import their `dist`), then checks `tsconfig.core.json` (core src only, no DOM, no tests) and `tsconfig.all.json` (everything else, including all `*.test.ts`), then runs `svelte-check` on the frontend workspace.
- Before handing off: `bun run check` (full gate: typecheck + lint + test) plus `bun run build`.
- CLI from a checkout (after `bun run build`): `bun run cli -- inspect <file.unitypackage>`.
- This is a Windows dev machine: verify zip output with System32 `tar.exe` (bsdtar); GNU tar cannot read zips.

## Build and layout invariants

- Build order is core -> backend -> frontend (root `bun run build`); backend typechecks against `packages/core/dist/*.d.ts`, so core must build first. Do not reorder.
- `packages/backend/tsconfig.build.json` is the tsc build config; it is deliberately not named `tsconfig.json` so bun test and editors walking up from backend files find the root `tsconfig.json`, whose paths map `@upi/core` to src.
- Svelte 5 on TypeScript 7: root `tsconfig.json` and `tsconfig.all.json` carry the `contentMappers` entry (`@sveltejs/ts-content-mapper`); `bun check -p tsconfig.all.json` runs with `--runExternalCode`; `packages/frontend/src/svelte.d.ts` is the ambient `*.svelte` fallback for `bun lint --type-aware`, which cannot execute mappers -- do not delete it. Do not add a `packages/frontend/tsconfig.json`: it would hijack bun test's `@upi/core` resolution away from the root paths.
- After any failed `tsc` run, delete stray `*.js`, `*.d.ts`, `*.js.map` from `packages/*/src/`: `tsc` emits even when the build fails, and Vite resolves a literal `x.js` in src over `x.ts`, causing stale-code and duplicate-module bugs.
- Generated, gitignored, never hand-edit: `packages/*/dist/`, `packages/frontend/e2e/fixtures/`, `test-results/`, `playwright-report/`.
- `packages/backend/bin/upi.ts` is a hand-written shebang shim run by bun, not build output.
- `.gitattributes` pins `*.ts`/`*.toml`/`*.svelte`/`*.css` to `text eol=lf`; keep working-tree sources LF so local test runs read the same bytes as CI checkouts (CRLF sources once diverged the two).

## Conventions

- Lint/format: `bun lint --no-script` plus `bun fmt --no-script --check` (Biome check parity); style lives in bunfig.toml (printWidth 100, LF) - after adding files run `bun fmt --no-script`.
- Tests are co-located as `src/*.test.ts`; Playwright specs live in `packages/frontend/e2e/*.spec.ts` -- bun test discovers `*.test.ts` only, so keep the two suffixes distinct. Component DOM tests (`components.test.ts`, `perf.budget.ts`) server-render `.svelte` through `src/svelte-ssr.ts` (svelte/compiler into a temp dir with import rewriting), because bun test cannot load `.svelte` natively; pane components keep their `@upi/core` imports type-only so the temp modules resolve.
- Buffered and streaming parsing share one grouper; `unitypackage.test.ts` pins `scanUnityPackage` against `parseUnityPackage` -- keep that parity and never weaken those assertions to get green.
- User-visible UI copy is pinned by the E2E suite (exact strings); treat wording changes as contract changes.
- Release ritual: bump all four `package.json` versions together, tag `vX.Y.Z`, push, then `gh release create` attaching a zip of `packages/frontend/dist` (built with relative `base: './'` so it hosts anywhere).
