import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

interface DroppedFile {
  name: string;
  buffer: Buffer;
}

async function fixture(name: string): Promise<Buffer> {
  return readFile(join(fixturesDir, name));
}

async function dropFiles(page: Page, files: DroppedFile[]): Promise<void> {
  const dataTransfer = await page.evaluateHandle(
    (payload) => {
      const data = new DataTransfer();
      for (const file of payload) {
        const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
        data.items.add(new File([bytes], file.name));
      }
      return data;
    },
    files.map((file) => ({ name: file.name, base64: file.buffer.toString("base64") })),
  );
  await page.dispatchEvent("body", "dragover", { dataTransfer });
  await page.dispatchEvent("body", "drop", { dataTransfer });
}

async function loadSample(page: Page): Promise<void> {
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
  ]);
  await expect(page.locator("#package-list")).toContainText("sample.unitypackage");
}

function treeRow(page: Page, name: string): Locator {
  // Anchor on the leaf list item: ancestor folder rows also contain the
  // file's text, so plain hasText matching would hit them first.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page
    .locator("#tree li")
    .filter({ hasText: new RegExp(`^${escaped}`) })
    .first();
}

test("page loads with a ready status", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("Ready");
  await expect(page.locator("h1")).toContainText("Unity Package Inspector");
  // Unity disabled idiom: dimmed but visible, tooltip says why.
  await expect(page.locator("#compare")).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#clear")).toHaveAttribute("aria-disabled", "true");
});

test("idle panes are always present and invite the action", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#summary")).toContainText("No package selected.");
  await expect(page.locator("#details")).toContainText("Select an entry to see its details.");
});

test("the status bar carries the full message in its title", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  const status = page.locator("#status");
  const text = await status.textContent();
  expect(text).toContain("loaded 1 package");
  // The one-line bar ellipsizes visually; the title holds the whole message.
  await expect(status).toHaveAttribute("title", text ?? "");
});

test("package selection repaints in place and keeps focus", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  const secondButton = page.locator("#package-list [data-select-package]", {
    hasText: "second.unitypackage",
  });
  // Keyboard activation: WebKit does not focus buttons on mouse click, so
  // the invariant is tested where it lives -- activation must not rebuild
  // the list and drop the focused element.
  await secondButton.focus();
  await page.keyboard.press("Enter");
  await expect(secondButton).toBeFocused();
  await expect(page.locator("#content-title")).toContainText("second.unitypackage");
  await expect(page.locator("#package-list li[data-selected='true'] .marker")).toHaveText(
    "[selected] ",
  );
});

test("arrow keys move between package rows without wrapping", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  const buttons = page.locator("#package-list [data-select-package]");
  await buttons.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content-title")).toContainText("second.unitypackage");
  await page.keyboard.press("ArrowDown");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(buttons.first()).toBeFocused();
});

test("drag-and-drop renders the package tree and summary", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
  ]);
  await expect(page.locator("#package-list")).toContainText("sample.unitypackage");
  await expect(page.locator("#package-list")).toContainText("5 entries (3 files, 2 directories)");
  await expect(page.locator("#tree")).toContainText("Scripts/");
  await expect(page.locator("#tree")).toContainText("Runner.cs");
  await expect(page.locator("#tree")).toContainText("native.dll");
  await expect(page.locator("#tree")).toContainText("8 KiB");
  await expect(page.locator("#summary")).toContainText("sample.unitypackage");
  // The summary pane renders one single-line row per stat.
  await expect(page.locator("#summary tr", { hasText: /^Entries/ })).toHaveText("Entries5");
  await expect(page.locator("#summary tr", { hasText: /^Files/ })).toHaveText("Files3");
  await expect(page.locator("#summary tr", { hasText: /^Directories/ })).toHaveText("Directories2");
});

test("file picker input also loads a package", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles("#file", join(fixturesDir, "sample.unitypackage"));
  await expect(page.locator("#package-list")).toContainText("sample.unitypackage");
  await expect(page.locator("#tree")).toContainText("Runner.cs");
});

test("the Add Packages button opens the picker from the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.focus("#add-files");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;
});

test("Ctrl+F focuses the search and Esc reverts the query", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.keyboard.press("Control+f");
  await expect(page.locator("#search")).toBeFocused();
  await page.keyboard.type("runner");
  await expect(treeRow(page, "Runner.cs")).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("native.dll");
  await page.keyboard.press("Escape");
  await expect(page.locator("#search")).toHaveValue("");
  await expect(treeRow(page, "native.dll")).toBeVisible();
});

test("details button shows guid, importer and meta text", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await treeRow(page, "Runner.cs").locator("button[data-select]").click();
  await expect(page.locator("#details")).toContainText("22222222222222222222222222222222");
  await expect(page.locator("#details")).toContainText("MonoImporter");
  await expect(page.locator("#details")).toContainText("serializedVersion");
  // Selecting a row paints it with the Editor's blue fill.
  await expect(treeRow(page, "Runner.cs")).toHaveAttribute("data-entry-selected", "true");
});

test("save button downloads the exact asset bytes", async ({ page }, testInfo) => {
  await page.goto("/");
  await loadSample(page);
  const downloadPromise = page.waitForEvent("download");
  await treeRow(page, "Runner.cs").locator("button[data-save]").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("Runner.cs");
  const target = testInfo.outputPath("Runner.cs");
  await download.saveAs(target);
  const saved = await readFile(target);
  expect(saved.toString("utf8")).toBe(
    "using UnityEngine;\n\npublic class Runner : MonoBehaviour {}\n",
  );
});

test("save package as .zip downloads a valid archive", async ({ page }, testInfo) => {
  await page.goto("/");
  await loadSample(page);
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#save-zip").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("sample.zip");
  const target = testInfo.outputPath("sample.zip");
  await download.saveAs(target);
  const zip = await readFile(target);
  // Local file header signature, then the central directory signature.
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
  const name = "Assets/Scripts/Runner.cs";
  expect(zip.includes(Buffer.from(name, "utf8"))).toBe(true);
  expect(zip.includes(Buffer.from(`${name}.meta`, "utf8"))).toBe(true);
});

test("extract to folder follows File System Access availability", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  const supported = await page.evaluate(() => "showDirectoryPicker" in window);
  const button = page.locator("#extract-folder");
  if (supported) {
    await expect(button).toBeVisible();
    await expect(button).toContainText("Extract to Folder...");
  } else {
    await expect(button).toHaveCount(0);
  }
  await expect(page.locator("#save-zip")).toBeVisible();
});

test("extract to folder disappears without File System Access", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showDirectoryPicker", { get: () => undefined });
  });
  await page.goto("/");
  await loadSample(page);
  await expect(page.locator("#extract-folder")).toHaveCount(0);
  await expect(page.locator("#save-zip")).toBeVisible();
});

test("unparseable files land in the list with their error", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "not-a-package.txt", buffer: await fixture("not-a-package.txt") },
  ]);
  await expect(page.locator("#package-list")).toContainText("not-a-package.txt");
  await expect(page.locator("#package-list")).toContainText("failed");
  await expect(page.locator("#status")).toContainText("could not be parsed");
});

test("multiple packages can be loaded and switched", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  await expect(page.locator("#package-list li")).toHaveCount(2);
  await expect(page.locator("#tree")).toContainText("Runner.cs");

  await page
    .locator("#package-list [data-select-package]", { hasText: "second.unitypackage" })
    .click();
  await expect(page.locator("#content-title")).toContainText("second.unitypackage");
  await expect(page.locator("#tree")).toContainText("readme.txt");
  await expect(page.locator("#tree")).not.toContainText("Runner.cs");

  await page
    .locator("#package-list [data-select-package]", { hasText: "sample.unitypackage" })
    .click();
  await expect(page.locator("#tree")).toContainText("Runner.cs");
});

test("remove button drops a package from the list", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.locator("#package-list [data-remove-package]").click();
  await expect(page.locator("#package-list")).toContainText("No packages loaded yet.");
  await expect(page.locator("#tree")).toContainText(
    "Add or drop a .unitypackage to see its contents.",
  );
});

test("clear all resets the explorer", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.locator("#clear").click();
  await expect(page.locator("#package-list")).toContainText("No packages loaded yet.");
  await expect(page.locator("#status")).toContainText("Cleared.");
});

test("search filters the tree and shows the match count", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.fill("#search", "runner");
  await expect(treeRow(page, "Runner.cs")).toBeVisible();
  await expect(page.locator("#tree")).toContainText("1 of 5 entries match.");
  await expect(page.locator("#tree")).not.toContainText("native.dll");
  await page.fill("#search", "RUNNER");
  await expect(treeRow(page, "Runner.cs")).toBeVisible();
  await page.fill("#search", "");
  await expect(treeRow(page, "native.dll")).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("entries match.");
});

test("search matches meta text, not just paths", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.fill("#search", "monoimporter");
  await expect(treeRow(page, "Runner.cs")).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("package.json");
  await expect(page.locator("#tree")).toContainText("1 of 5 entries match.");
});

test("a search without matches says so", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.fill("#search", "zzz");
  await expect(page.locator("#tree")).toContainText('No matches for "zzz".');
  await expect(page.locator("#tree")).not.toContainText("Runner.cs");
});

test("all-packages search lists matches from every loaded package", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  await page.selectOption("#search-scope", "all");
  await page.fill("#search", "readme");
  await expect(page.locator("#tree")).toContainText("Search results");
  await expect(page.locator("#tree")).toContainText("1 match across 1 package.");
  await expect(page.locator("#tree")).toContainText("second.unitypackage");
  await expect(page.locator("#tree")).toContainText("Assets/Only/readme.txt");
  await expect(page.locator("#tree")).not.toContainText("Runner.cs");
  await page.fill("#search", "assets");
  await expect(page.locator("#tree")).toContainText("7 matches across 2 packages.");
});

test("results table columns sort ascending then descending", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  await page.selectOption("#search-scope", "all");
  await page.fill("#search", "assets");
  const sizeHeader = page.locator("#tree thead th").nth(3);
  await sizeHeader.locator("button").click();
  await expect(sizeHeader).toContainText("Size ^");
  const rows = page.locator("#tree tbody tr");
  await expect(rows).toHaveCount(7);
  await expect(rows.nth(0)).toContainText("directory");
  await expect(rows.nth(6)).toContainText("native.dll");
  await sizeHeader.locator("button").click();
  await expect(sizeHeader).toContainText("Size v");
  await expect(rows.nth(0)).toContainText("native.dll");
  const pathHeader = page.locator("#tree thead th").nth(1);
  await pathHeader.locator("button").click();
  await expect(pathHeader).toContainText("Path ^");
  await expect(rows.nth(0).locator("td").nth(1)).toHaveText("Assets");
});

test("result details button opens the entry in its package", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "second.unitypackage", buffer: await fixture("second.unitypackage") },
  ]);
  await page.selectOption("#search-scope", "all");
  await page.fill("#search", "readme");
  await page.locator("#tree [data-result-select]").click();
  await expect(page.locator("#content-title")).toContainText("second.unitypackage");
  await expect(page.locator("#details")).toContainText("Assets/Only/readme.txt");
  await expect(page.locator("#details")).toContainText("66666666666666666666666666666666");
});

test("compare needs two packages", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  const compare = page.locator("#compare");
  await expect(compare).toHaveAttribute("aria-disabled", "true");
  await expect(compare).toHaveAttribute("title", "Load at least two packages to compare.");
  // The dimmed button stays operable; it answers in the status line.
  // force: true bypasses Playwright's enabled check, which the aria state
  // trips even though the button is clickable.
  await compare.click({ force: true });
  await expect(page.locator("#status")).toContainText("Load at least two packages to compare.");
  await expect(page.locator("#tree")).toContainText("Runner.cs");
});

test("compare shows the diff between two packages", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "third.unitypackage", buffer: await fixture("third.unitypackage") },
  ]);
  await expect(page.locator("#compare")).not.toHaveAttribute("aria-disabled", "true");
  await page.locator("#compare").click();
  await expect(page.locator("#compare")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#content-title")).toContainText("Compare");
  // The toolbar slot is reserved: the find controls swap out for the
  // compare selects inside the same box instead of the row disappearing.
  await expect(page.locator("#search")).toBeHidden();
  await expect(page.locator("#search-scope")).toBeHidden();
  await expect(page.locator("#compare-base")).toBeVisible();
  await expect(page.locator("#compare-other")).toBeVisible();
  await expect(page.locator("#tree")).toContainText(
    "sample.unitypackage vs third.unitypackage: 1 added, 1 removed, 1 changed, 3 unchanged.",
  );
  const rows = page.locator("#tree tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("added");
  await expect(rows.nth(0)).toContainText("Assets/extra.txt");
  await expect(rows.nth(0)).toContainText("37 B");
  await expect(rows.nth(1)).toContainText("removed");
  await expect(rows.nth(1)).toContainText("Assets/Plugins/native.dll");
  await expect(rows.nth(2)).toContainText("changed");
  await expect(rows.nth(2)).toContainText("Assets/Scripts/Runner.cs");
  await expect(rows.nth(2)).toContainText("59 B");
  await expect(rows.nth(2)).toContainText("91 B");
});

test("swapping the compare pair flips added and removed", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "third.unitypackage", buffer: await fixture("third.unitypackage") },
  ]);
  await page.locator("#compare").click();
  await expect(page.locator("#tree")).toContainText("sample.unitypackage vs third.unitypackage");
  await page.selectOption("#compare-base", { label: "third.unitypackage" });
  await expect(page.locator("#tree")).toContainText(
    "third.unitypackage vs sample.unitypackage: 1 added, 1 removed, 1 changed, 3 unchanged.",
  );
  const rows = page.locator("#tree tbody tr");
  await expect(rows.nth(0)).toContainText("added");
  await expect(rows.nth(0)).toContainText("Assets/Plugins/native.dll");
  await expect(rows.nth(1)).toContainText("removed");
  await expect(rows.nth(1)).toContainText("Assets/extra.txt");
});

test("compare row details opens the entry and leaves compare mode", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "third.unitypackage", buffer: await fixture("third.unitypackage") },
  ]);
  await page.locator("#compare").click();
  await page.locator("#tree tbody tr").nth(2).locator("[data-result-select]").click();
  await expect(page.locator("#details")).toContainText("Assets/Scripts/Runner.cs");
  await expect(page.locator("#details")).toContainText("22222222222222222222222222222222");
  await expect(page.locator("#content-title")).toContainText("sample.unitypackage");
  await expect(page.locator("#tree")).toContainText("Runner.cs");
  await expect(page.locator("#tree")).not.toContainText("Differences");
});

test("compare toggles off with the header button", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "sample.unitypackage", buffer: await fixture("sample.unitypackage") },
    { name: "third.unitypackage", buffer: await fixture("third.unitypackage") },
  ]);
  await page.locator("#compare").click();
  await expect(page.locator("#content-title")).toContainText("Compare");
  await page.locator("#compare").click();
  await expect(page.locator("#compare")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#content-title")).toContainText("sample.unitypackage");
  await expect(page.locator("#search")).toBeVisible();
  await expect(page.locator("#compare-base")).toBeHidden();
  await expect(page.locator("#tree")).toContainText("Runner.cs");
  await expect(page.locator("#tree")).not.toContainText("Differences");
});

test("large package renders lazily, hydrates on expand, and filters cleanly", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "large.unitypackage", buffer: await fixture("large.unitypackage") },
  ]);
  await expect(page.locator("#package-list")).toContainText("5051 entries");
  // Initial DOM stays bounded: only Assets/ and its 50 collapsed folders render.
  const initialCount = await page.locator("#tree li").count();
  expect(initialCount).toBeLessThan(100);
  await expect(page.locator('#tree details[data-tree-path="Assets/Folder_00"]')).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("item_00.txt");

  // Expanding a collapsed folder hydrates its children on demand.
  await page.locator('#tree details[data-tree-path="Assets/Folder_00"] > summary').click();
  await expect(treeRow(page, "item_00.txt")).toBeVisible();

  // Filtering to a narrow match renders and expands the matching branch directly.
  await page.fill("#search", "Folder_42/item_07");
  await expect(page.locator("#tree")).toContainText("1 of 5051 entries match.");
  await expect(treeRow(page, "item_07.txt")).toBeVisible();
});

test("folders wider than one page grow through Show more", async ({ page }) => {
  await page.goto("/");
  await dropFiles(page, [
    { name: "paging.unitypackage", buffer: await fixture("paging.unitypackage") },
  ]);
  await expect(page.locator("#package-list")).toContainText("619 entries");
  const folder = page.locator('#tree details[data-tree-path="Assets/Folder_00"]');
  await expect(folder).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("item_000.txt");

  // Expanding hydrates the first page: 200 files plus the Show more row.
  await folder.locator("> summary").click();
  const rows = folder.locator("ul > li");
  await expect(rows).toHaveCount(201);
  const more = folder.locator("[data-tree-more]");
  await expect(more).toHaveText("Show more (5 remaining)");
  await expect(more).toHaveAttribute("data-offset", "200");
  await expect(treeRow(page, "item_199.txt")).toBeVisible();
  await expect(page.locator("#tree")).not.toContainText("item_200.txt");

  // Show more appends the remaining page and then disappears.
  await more.click();
  await expect(rows).toHaveCount(205);
  await expect(folder.locator("[data-tree-more]")).toHaveCount(0);
  await expect(treeRow(page, "item_204.txt")).toBeVisible();
});
