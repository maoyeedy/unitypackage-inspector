# CLAUDE.md

Unity `.unitypackage` inspector: fully client-side web page (files never leave the browser), headless CLI, pure parser core. MIT, public on GitHub, deployed to Pages from main. No npm packages are published, by design.

## Architecture

- `packages/core` (`@upi/core`) -- internal layer: isomorphic parser (gzip, tar, Unity package model, meta, tree, zip writer). Zero runtime dependencies is a hard invariant across all packages; parsers and the zip writer are hand-rolled on purpose. No DOM and no Node-only APIs -- the only Node-only surface is the `@upi/core/testing` subpath (fixture/tar builders, imports `node:zlib`); never import it from frontend code.
- Parse is streaming-first: `scanUnityPackage` makes one pass, keeps small members (pathname, meta, preview, icon, manifest, each capped at 1 MiB) and exposes assets lazily through `readAsset` / `streamAssets`, which re-open the `ByteSource` per pass. The buffered `parseUnityPackage` / `readTar` / `gunzip` remain for small inputs and tests; new surfaces build on the streaming API.
- `packages/backend` (`@upi/backend`) -- headless layer: Node API plus the `upi` CLI (`inspect`, `extract`). Imports core only.
- `packages/frontend` (`@upi/frontend`) -- the web page: Vite + vanilla DOM. Imports `@upi/core` directly in the browser; never imports backend.
- UI follows the design system in `docs/design.md`: `packages/frontend/src/theme.css` owns tokens, colors, type and component skin; `packages/frontend/src/layout.css` stays layout-only (grid, overflow, breakpoints). Read `docs/roadmap.md` before planning features -- it is the direction of record.

## Commands

- Unit tests: `npm test` (Vitest; the alias maps `@upi/core` to src, so no build is needed).
- E2E (Playwright, chromium): one-time `npx playwright install chromium` per machine, then `npm run test:e2e` (builds core, generates fixtures, serves the built page on 4173).
- Before handing off: `npm run lint && npm run typecheck && npm test && npm run build`.
- CLI from a checkout: `npm run cli -- inspect <file.unitypackage>` -- npm drops the subcommand without `--`.
- This is a Windows dev machine: verify zip output with System32 `tar.exe` (bsdtar); GNU tar cannot read zips.

## Build and layout invariants

- Build order is core -> backend -> frontend (root `npm run build`); backend typechecks against `packages/core/dist/*.d.ts`, so core must build first. Do not reorder.
- After any failed `tsc` run, delete stray `*.js`, `*.d.ts`, `*.js.map` from `packages/*/src/`: `tsc` emits even when the build fails, and Vite resolves a literal `x.js` in src over `x.ts`, causing stale-code and duplicate-module bugs.
- Generated, gitignored, never hand-edit: `packages/*/dist/`, `packages/frontend/e2e/fixtures/`, `test-results/`, `playwright-report/`.
- `packages/backend/bin/upi.js` is a hand-written shebang shim, not build output.

## Conventions

- Biome 2 config schema: `linter.rules.preset: "recommended"` (not `rules.recommended`); after adding files run `npx biome check --write .`.
- Tests are co-located as `src/*.test.ts`; Playwright specs live in `packages/frontend/e2e/*.spec.ts` -- keep Vitest include patterns pointed at `*.test.ts` only.
- Release ritual: bump all four `package.json` versions together, tag `vX.Y.Z`, push, then `gh release create` attaching a zip of `packages/frontend/dist` (built with relative `base: './'` so it hosts anywhere).
