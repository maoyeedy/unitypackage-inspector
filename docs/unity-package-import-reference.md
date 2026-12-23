# Unity .unitypackage import behavior -- objective reference

Compiled 2026-12-23 for the redesign effort. This document states facts with sources and flags
what is unverified. It contains no design opinions. User-facing warning text and design decisions
must cite this document, and must not state anything listed under "Open items" as fact.

Source quality legend:

- `[engine]` -- UnityCsReference checkout pinned to Editor 7000.0.0b1 (obtained via the unity-kit
  `csref.ts` helper). Managed reference source only; the decisive native conflict code
  (`AssetPackage::ImportPackage`) is not published, so engine evidence here is the managed-side
  contract and UI text that state native-computed decisions verbatim.
- `[manual]` -- official Unity manual or scripting API documentation.
- `[tracker]` -- Unity issue tracker.
- `[forum]` -- Unity Discussions user reports, dated; anecdotal, treated as leads, not fact.
- `[thirdparty]` -- third-party documentation.

## 1. Identity model

- Assets are indexed by GUID, never by name or folder; the GUID lives in the `.meta` file.
  `[forum]` Unity staff answer, 2015-02-16 (discussions.unity.com/t/new-plugininspector-issues/555330/51);
  reaffirmed 2022-12-01 (discussions.unity.com/t/scene-deleted-when-imported-a-package/901767).

## 2. Conflict resolution -- current engine evidence (7000.0.0b1)

The native side computes per-item conflict flags and hands them to the managed import UI through
`ImportPackageItem` (`Editor/Modules/AssetPackageEditor/Managed/AssetPackage.bindings.cs`):
`existingAssetPath`, `exportedAssetPath`, `destinationAssetPath`, `guid`, `exists`,
`assetChanged`, `pathConflict`, `projectAsset`, `isRestricted`, `isFolder`.

- **Case A -- same path, different GUID** (`pathConflict` true). The engine's own warning tooltip
  states verbatim: "Warning: File exists in project, but with different GUID. Will override
  existing asset which may be undesired."
  `[engine]` `Editor/Modules/AssetPackageUIEditor/Managed/PackageImportTreeView.cs:330`.
- **Case B -- same GUID, different path** (`existingAssetPath` non-empty and different from
  `destinationAssetPath`). The engine's own warning tooltip states verbatim: "Warning: A file
  exists in this project with the same GUID. This Asset being imported will be assigned a new
  GUID. References to the asset being imported in other imported Assets will be replaced with a
  reference to: " + existingAssetPath.
  `[engine]` `PackageImportTreeView.cs:394, 430-437`.

Caveat: these tooltips are the managed UI's statement of native-computed flags. The native
decision code itself is not published, so the tooltips are the strongest available engine
evidence, not proof of the final write behavior.

## 3. Conflict resolution -- historical documented behavior

- Unity 5.0 changed package conflict handling: "Packages with file names that already exist in
  the project, but with different GUIDs will have these files imported with a unique file name."
  `[manual]` Unity 5.5 manual, UpgradeGuide5-Misc (docs.unity3d.com/550/Documentation/Manual/UpgradeGuide5-Misc.html).
  Before 5.0 the behavior was replace.
- Unity staff, 2015-02-16: the old "override with different GUID" behavior "was a bug, and caused
  a lot of other issues with package importing". `[forum]` same thread as section 1.
- Reading sections 2 and 3 together: Case A appears to have changed between Unity 5.0
  (rename-and-keep-both) and 7000.0 (override with warning). Which version changed it, and
  whether the tooltip matches the final write behavior, is unverified.

## 4. The "Package corrupted, deduced GUID exists but at different destination path, refusing

import" error

- The string does not exist anywhere in UnityCsReference; it is a native-binary string.
  `[engine]` rg across the whole 7000.0.0b1 checkout, zero hits.
- It was a Unity 5.5.0b6 regression (issue 837480), reported mostly when importing Asset Store
  packages that contain ProjectSettings; the tracker marks it fixed in 5.5.0, though user comments
  report it into 5.5.0f3, and 5.5.0b10 release notes list it as a known issue.
  `[tracker]` issuetracker.unity3d.com issue 837480, 2016-10-03; `[forum]` multiple 2016 reports.
- A 2020 Japanese user report concludes the error can appear while the import still works.
  `[forum]` unitygame.slavesystems.com, 2020-05-01.
- Conclusion: this error is a version-specific regression message, not standard conflict
  behavior. It must not be cited as "Unity refuses imports on GUID conflict".

## 5. Conflicting user reports (unresolved leads)

- 2022-12-01 `[forum]`: a package update overwrote a scene the user had moved and renamed,
  because the GUID still matched; answer states the package "owns" the scene by GUID and
  overwrites it on update wherever it lives.
- 2022 `[forum]` (note.com, Japanese, Unity 2022): same-GUID import shows "The asset you are
  trying to import will be assigned a new GUID", matching the current Case B tooltip.
- `[thirdparty]` guavaman.com Sprite Factory docs: same GUID anywhere in the project is replaced
  in place and keeps its existing path; same path with a different GUID is not replaced, the
  existing GUID is kept, and references inside the package to the incoming GUID break.
- These reports conflict with each other and partly with section 2. They are leads for a live
  test, not facts.

## 6. Import workflow facts (Editor)

- Interactive import opens the `PackageImport` wizard, invoked from native code; items arrive via
  `Marshalling::GetImportPackageItems`. `[engine]` `Editor/Modules/AssetPackageUIEditor/Managed/PackageImport.cs:81-90`.
- Unchanged items and ProjectSettings rows are not user-toggleable in the tree.
  `[engine]` `PackageImportTreeView.cs:132`.
- `ProjectSettings/ProjectVersion.txt` is always skipped (never imported, to avoid downgrading
  the Editor version); other `ProjectSettings/*` items become a second wizard step.
  `[engine]` `PackageImport.cs:644-654`.
- Invalid paths trigger a dialog: import the valid paths or cancel. `[engine]` `PackageImport.cs:539-548`.
- Restricted assets are blocked with "These assets can not be imported, as they do not comply
  with Unity's guidelines". `[engine]` `PackageImport.cs:186-211`.
- When nothing changed: "Nothing to import! All assets from this package are already in your
  project." `[engine]` `PackageImport.cs:149-161`.
- Non-interactive import uses `ImportPackageOptions.NoGUI`; conflict handling then happens
  natively with no user input. `[engine]` `AssetPackage.bindings.cs:53-56`.
- Lifecycle callbacks: `importPackageStarted`, `importPackageCompleted`, `importPackageCancelled`,
  `importPackageFailed`, `onImportPackageItemsCompleted`. `[engine]` `Editor/Mono/AssetDatabase/AssetDatabase.cs`;
  `[manual]` docs.unity.com 7000.0 scripting API, `AssetDatabase.ImportPackageCallback`.
- `AssetDatabase.ImportPackage` is obsolete and forwards to `UnityEditor.AssetPackage.Package.Import`.
  `[engine]` `Modules/AssetDatabase/Editor/ScriptBindings/AssetDatabase.bindings.cs`.
- The manual describes the import window as showing all items selected, with the user clearing
  what they do not want; complete projects get a confirmation dialog first.
  `[manual]` docs.unity3d.com/Manual/upm-ui-import.html.

## 7. Open items -- require a live test in Editor 7000.0.0b1 before any warning text is written

1. Case A final outcome in the current version: override at the existing path (per the current
   tooltip) or import under a unique name (per the Unity 5.0 manual)?
2. Case B final outcome when the existing same-GUID asset was moved or renamed: new GUID for the
   incoming asset (per the current tooltip) or in-place replace of the moved asset (per the 2022
   forum report)?
3. Whether the Case A/B warnings appear only in the interactive dialog or also in non-interactive
   imports.
4. Which Unity version changed Case A from rename-and-keep-both to override.

## Source list

- UnityCsReference 7000.0.0b1 checkout (via unity-kit `csref.ts` against the farm `unity-project`);
  files cited inline in sections 2 and 6.
- docs.unity3d.com/550/Documentation/Manual/UpgradeGuide5-Misc.html (Unity 5.0 package changes).
- docs.unity3d.com/Manual/upm-ui-import.html and docs.unity.com 6000.6/7000.0 scripting API pages
  for `AssetDatabase.ImportPackage`, `ImportPackageCallback`, `AssetPackage.Package.Import`.
- issuetracker.unity3d.com issue 837480 (2016-10-03); unity.com/releases/editor/beta/5.5.0b10.
- discussions.unity.com threads: /t/new-plugininspector-issues/555330 (2015-01/02),
  /t/unity5-and-custom-packages-imports/572510 (2015-03),
  /t/scene-deleted-when-imported-a-package/901767 (2022-12),
  /t/package-corrupted-deduced-guid-exists-but-at-different-destination-path-refusing-import/620380 (2016-03),
  /t/importing-assets-scene-warning-file-exists-in-project-but-with-different-guid/910336 (2023-02).
- guavaman.com/projects/spritefactory/docs/pages/WorkingInMultipleProjects.html (third-party).
- note.com/watahumi_mina/n/n18b501efafcf (2022, Japanese; Unity 2022 GUID behavior).
