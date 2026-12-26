# Roadmap

Planning doc for Unpackage. Layout convention: ../../scope.md, "Member layout".

## Now

2.0.0: the page on the shared design kit, the names `Unpackage` and `unpackage`, and bug fixes. Release steps are in
`CLAUDE.md`.

## Decisions

Locked; settled means settled.

- **Zero runtime dependencies** across all packages; parsers and zip writers are hand-rolled on purpose.
- **Streaming-first parse:** one pass, small members in memory (capped), assets lazy via `readAsset` / `streamAssets`.
- **Files never leave the machine:** fully client-side page, no uploads.
- **Modern browsers only** (`DecompressionStream`, `file.stream()`); no polyfills by design.
- **No npm packages are published**, by design.
