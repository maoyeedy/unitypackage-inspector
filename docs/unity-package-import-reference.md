# Unity .unitypackage import behavior -- consolidated reference

Compiled 2026-12-23, consolidated the same day. Facts only, with status labels: **tested** (live
Editor test, version recorded), **tooltip** (engine UI text), **user report** (anecdotal forum
report), **manual** (official Unity docs). Design decisions and user-facing wording must cite
this document and must not state anything under "Still open" as fact; for untested behavior use
wording that holds either way: "Conflicts with an existing file. Importing may replace it or
break references."

## Identity

Assets are indexed by GUID (stored in the `.meta` file), never by path or name. [user report:
Unity staff 2015-02-16, reaffirmed 2022-12-01]

## Import conflict outcomes -- tested 2026-12-23

Tested on Editor 7000.0.0b1 (6a6fc7a3751b) and 6000.3.27f1 (672d562a42a7), identical outcomes,
via scripted batchmode import (NoGUI). Packages built with this repo's `buildUnityPackage`
fixture builder; prefab references recorded as YAML before/after.

| Case                                       | Outcome                                                                                                                             | References                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| A: same path, different GUID               | Existing asset overridden in place; its `.meta` fully replaced, so the asset now carries the package's GUID; no renamed copy        | Project references to the old GUID break (dangling)    |
| B: same GUID, different path               | Existing asset untouched; new file at the package path with the package's content but a brand-new GUID (package GUID not honored)   | Survive                                                |
| C: both collisions on one file             | Rules compose: override in place AND a new GUID; both warnings logged                                                               | Path-collision refs break; GUID-collision refs survive |
| D: same GUID after the user moved the file | Moved file never overwritten in place; the GUID owner keeps its GUID wherever moved; a new file at the vacated path gets a new GUID | Survive and resolve to the moved location              |

Engine tooltips (7000.0.0b1, `PackageImportTreeView.cs:330,394`) match the tested A and B
outcomes for scripted import. The interactive import window was not tested. A 2022 forum report
claimed moved same-GUID assets are overwritten in place; tested case D contradicts it -- tested
wins.

## Historical change

The Unity 5.0 manual states same-path-different-GUID files were imported under a unique name
(rename-and-keep-both). Tested behavior on 6000.3 and 7000.0 is override-in-place, so case A
changed between 5.0 and 6000.3; the exact version is unknown (see Still open).

## The "Package corrupted, deduced GUID ... refusing import" error

A Unity 5.5.0b6 regression (issue 837480), a native-binary string absent from UnityCsReference,
reported mostly for Asset Store packages containing ProjectSettings. It is not standard conflict
behavior and must not be cited as "Unity refuses imports on GUID conflict".

## Editor import workflow facts

- `ProjectSettings/ProjectVersion.txt` is never imported; other `ProjectSettings/*` items become
  a second dialog step. [engine: `PackageImport.cs`]
- Invalid paths trigger an import-valid-or-cancel dialog; restricted assets are blocked;
  unchanged items are not toggleable in the tree. [engine]
- Scripted import uses `ImportPackageOptions.NoGUI`; lifecycle callbacks: importPackageStarted /
  Completed / Cancelled / Failed. [engine + manual]
- The interactive window shows all items selected; the user clears what they do not want.
  [manual]

## Still open (not tested)

1. Interactive import window behavior -- e.g. whether one file with both conflicts shows one or
   both warnings (a review claims only the path warning shows; unverified).
2. Which Unity version changed case A from rename-and-keep-both to override-in-place.
3. Editors installed but untested: 7000.0.0a16, 6000.3.5f1, 2022.3.62f3.

## Sources

- UnityCsReference 7000.0.0b1 checkout (via unity-kit `csref.ts`): `AssetPackage.bindings.cs`,
  `PackageImportTreeView.cs`, `PackageImport.cs`, `AssetDatabase.cs`.
- Live test 2026-12-23: throwaway projects, logs and before/after listings in a local temp dir
  (untracked); method and verbatim log lines preserved in the 2026-12-23 commits of this file.
- docs.unity3d.com/550/Documentation/Manual/UpgradeGuide5-Misc.html (Unity 5.0 package changes);
  docs.unity3d.com/Manual/upm-ui-import.html; Unity issue tracker issue 837480.
- Forum leads (anecdotal, superseded by tested results where they conflict):
  discussions.unity.com/t/new-plugininspector-issues/555330 and
  /t/scene-deleted-when-imported-a-package/901767.
