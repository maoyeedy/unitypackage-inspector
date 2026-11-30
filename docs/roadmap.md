# Roadmap

Direction markers for where this project goes next. This is intent, not
design; every item below gets its own design pass before implementation.

## Shipped in v0.1.0

- Drag & drop a single `.unitypackage` onto the page: parsed fully
  client-side, browsable as a file tree, with per-file metadata (GUID,
  importer, meta text, preview image) and per-file save.
- CLI (`upi inspect` / `upi extract`) for scripted, CI-friendly verification,
  with Unity-style `.meta` sidecar extraction.
- Headless Node API (`@upi/backend`) and a pure isomorphic parser
  (`@upi/core`).

## UI/UX - the full-suite explorer (next milestone)

Grow the single-file page into a package explorer, laid out in the spirit of
the Unity Editor:

- Load a whole folder of `.unitypackage` files at once (directory picker /
  File System Access API).
- Left pane: list of loaded `.unitypackage` files with per-package stats.
- Right pane: file tree of the selected package.
- Header: global actions (add packages, clear, extract all).
- Footer: action bar plus metadata of the current selection (GUID, importer,
  sizes, preview).
- A deliberate styling pass (design system, fonts, color, dark mode). v0.1
  intentionally ships with zero CSS; this section owns that work.
- Extract-all in the browser: zip download or File System Access API.

## Backend / core

- Streaming parse for multi-GB packages (streaming gzip + tar, no
  whole-file buffering).
- Optional self-hostable HTTP API wrapping the same service layer, for team
  use cases that do want a server.
- Revisit packing (creating `.unitypackage` files), replacing the older
  one-off packer experiments.

## Quality

- Playwright E2E covering drag & drop, tree browsing, and save.
- Fuzz and property tests for the tar reader, including real-world packages
  from the wild.
- Performance budgets and large-package stress fixtures.
