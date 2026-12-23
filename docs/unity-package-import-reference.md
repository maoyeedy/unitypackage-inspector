# Unity .unitypackage import behavior -- consolidated reference

Compiled 2026-12-23, conflict outcomes retested 2026-12-24. Facts only, with status labels: **tested** (live
Editor test, version recorded), **tooltip** (engine UI text), **user report** (anecdotal forum
report), **manual** (official Unity docs). Design decisions and user-facing wording must cite
this document and must not state anything under "Still open" as fact; for untested behavior use
wording that holds either way: "Conflicts with an existing file. Importing may replace it or
break references."

## Identity

Assets are indexed by GUID (stored in the `.meta` file), never by path or name. [user report:
Unity staff 2015-02-16, reaffirmed 2022-12-01]

## Import conflict outcomes -- tested 2026-12-24

Tested on Editor 7000.0.0b1 and 6000.3.27f1 through the real Import window, with identical
outcomes. What decides a same-GUID import is the **file name**, not the folder.

| Case                                                             | Outcome                                                                                                    | References                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------- |
| A: same path, different GUID                                     | The file is replaced in place and takes the package's GUID; no renamed copy                                | To the old GUID: break       |
| B1: same GUID, other folder, same file name                      | The project's file is updated **where it is** and keeps its GUID; nothing is written at the package's path | Survive, and see the update  |
| B2: same GUID, different file name                               | The project's file is untouched; the package's file is added at its path with a brand-new GUID             | Survive, on the old file     |
| C1: GUID and path belong to two files, GUID owner's name same    | The GUID owner is updated where it is; the file at the package's path is untouched                         | Survive                      |
| C2: GUID and path belong to two files, GUID owner's name differs | The file at the package's path is replaced and gets a brand-new GUID; the GUID owner is untouched          | To the replaced file: break  |
| D1: same GUID after the user moved the file                      | As B1: the moved file is updated at its new location                                                       | Survive, and see the update  |
| D2: same GUID after the user renamed the file                    | As B2: the renamed file is untouched; the package's file is added with a new GUID                          | Survive, on the renamed file |
| E: GUID is not 32 hex digits                                     | The file is missing from the window and is not imported; no message                                        | --                           |
| F: two entries with one path                                     | Both are listed; only the last one in the package is written                                               | --                           |
| G: loose file beside a `.meta` with an invalid GUID (no import)  | Unity logs an error and ignores the file until the `.meta` is gone                                         | --                           |

The reference column for B to D follows from the GUIDs after the import; only case A and the
renamed cases were also checked on a prefab (2026-12-23).

This corrects the 2026-12-23 table, which said every same-GUID file is left alone and gets a new
GUID. That holds only for a changed file name. The 2022 forum report that moved assets are
overwritten in place was right.

Scripted import (`ImportPackageImmediately`) gave the same results for A to D on 6000.3.27f1. On
7000.0.0b1 only A, B1, B2, E and F were confirmed scripted, in batch mode.

### Repeating the test

- Make one temp project per Editor version as in the farm `CLAUDE.md`, "Unity probes".
- Write the starting files and their `.meta` files to disk, then `AssetDatabase.Refresh()`. A
  scripted `ImportPackage` finishes later than the call returns, and on 7000.0 it opens a
  "Missing Signature" window that blocks the Editor (exit 18) until that Editor is closed.
- Open the window with `AssetDatabase.ImportPackage(path, true)`; in a second `script run`, read
  `m_ImportPackageItems` from the `PackageImport` window and pass it to
  `PackageImportWizard.DoImportStep`. `destinationAssetPath` already shows where each file goes.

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

1. Which warning the window shows for a file with both conflicts. The item data flags the path
   conflict in case C2 and not in C1; the rendered tooltip was not read.
2. Which Unity version changed case A from rename-and-keep-both to override-in-place.
3. Editors installed but untested: 7000.0.0a16, 6000.3.5f1, 2022.3.62f3.

## Sources

- UnityCsReference 7000.0.0b1 checkout (via unity-kit `csref.ts`): `AssetPackage.bindings.cs`,
  `PackageImportTreeView.cs`, `PackageImport.cs`, `AssetDatabase.cs`.
- Live test 2026-12-23: throwaway projects, logs and before/after listings in a local temp dir
  (untracked); method and verbatim log lines preserved in the 2026-12-23 commits of this file.
- Live test 2026-12-24: temp projects driven through the unity CLI; method under "Repeating the
  test".
- docs.unity3d.com/550/Documentation/Manual/UpgradeGuide5-Misc.html (Unity 5.0 package changes);
  docs.unity3d.com/Manual/upm-ui-import.html; Unity issue tracker issue 837480.
- Forum leads (anecdotal, superseded by tested results where they conflict):
  discussions.unity.com/t/new-plugininspector-issues/555330 and
  /t/scene-deleted-when-imported-a-package/901767.
