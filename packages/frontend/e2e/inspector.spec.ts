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
  await expect(page.locator("#summary")).toContainText("5 (3 files, 2 directories)");
});

test("file picker input also loads a package", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles("#file", join(fixturesDir, "sample.unitypackage"));
  await expect(page.locator("#package-list")).toContainText("sample.unitypackage");
  await expect(page.locator("#tree")).toContainText("Runner.cs");
});

test("details button shows guid, importer and meta text", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await treeRow(page, "Runner.cs").locator("button[data-select]").click();
  await expect(page.locator("#details")).toContainText("22222222222222222222222222222222");
  await expect(page.locator("#details")).toContainText("MonoImporter");
  await expect(page.locator("#details")).toContainText("serializedVersion");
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
  await expect(page.locator("#tree")).toContainText("Select a package from the list.");
});

test("clear all resets the explorer", async ({ page }) => {
  await page.goto("/");
  await loadSample(page);
  await page.locator("#clear").click();
  await expect(page.locator("#package-list")).toContainText("No packages loaded yet.");
  await expect(page.locator("#status")).toContainText("Cleared.");
});
