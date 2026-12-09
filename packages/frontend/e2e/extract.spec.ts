import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

async function fixture(name: string): Promise<Buffer> {
  return readFile(join(fixturesDir, name));
}

async function loadSample(page: Page): Promise<void> {
  const sample = await fixture("sample.unitypackage");
  const dataTransfer = await page.evaluateHandle((base64) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    data.items.add(new File([bytes], "sample.unitypackage"));
    return data;
  }, sample.toString("base64"));
  await page.dispatchEvent("body", "dragover", { dataTransfer });
  await page.dispatchEvent("body", "drop", { dataTransfer });
  await expect(page.locator("#package-list")).toContainText("sample.unitypackage");
}

interface ExtractedRecord {
  dirs: string[];
  files: Record<string, number[]>;
  aborted: string[];
}

function installFakeDirectoryPicker(pauseOnFileIndex: number | null): string {
  return `(() => {
    const state = { dirs: [], files: {}, aborted: [] };
    let streamCount = 0;
    let releaseGate = null;
    window.__extracted = state;
    window.__releaseExtractGate = () => {
      if (releaseGate) {
        releaseGate();
        releaseGate = null;
      }
    };

    function concatChunks(chunks) {
      let total = 0;
      for (const c of chunks) total += c.length;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.length;
      }
      return Array.from(out);
    }

    function makeDir(prefix) {
      return {
        async getDirectoryHandle(name) {
          const path = prefix ? prefix + "/" + name : name;
          if (!state.dirs.includes(path)) state.dirs.push(path);
          return makeDir(path);
        },
        async getFileHandle(name) {
          const path = prefix ? prefix + "/" + name : name;
          return {
            async createWritable() {
              const chunks = [];
              const isMeta = path.endsWith(".meta");
              const myIndex = isMeta ? -1 : streamCount++;
              return {
                async write(chunk) {
                  if (!isMeta && ${JSON.stringify(pauseOnFileIndex)} === myIndex) {
                    await new Promise((resolve) => {
                      releaseGate = resolve;
                    });
                  }
                  chunks.push(new Uint8Array(chunk));
                },
                async close() {
                  state.files[path] = concatChunks(chunks);
                },
                async abort() {
                  state.aborted.push(path);
                },
              };
            },
          };
        },
      };
    }

    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => makeDir(""),
    });
  })();`;
}

test("extract to folder writes exact directories, files, and meta sidecars", async ({ page }) => {
  await page.addInitScript(installFakeDirectoryPicker(null));
  await page.goto("/");
  await loadSample(page);

  await page.locator("#extract-folder").click();
  await expect(page.locator("#status")).toContainText("Done: extracted 3 files");

  const extracted = await page.evaluate(
    () => (window as unknown as { __extracted: ExtractedRecord }).__extracted,
  );
  expect(extracted.dirs.sort()).toEqual(["Assets", "Assets/Plugins", "Assets/Scripts"]);
  expect(Object.keys(extracted.files).sort()).toEqual([
    "Assets.meta",
    "Assets/Plugins/native.dll",
    "Assets/Plugins/native.dll.meta",
    "Assets/Scripts.meta",
    "Assets/Scripts/Runner.cs",
    "Assets/Scripts/Runner.cs.meta",
    "Assets/package.json",
    "Assets/package.json.meta",
  ]);
  const runnerText = Buffer.from(extracted.files["Assets/Scripts/Runner.cs"] ?? []).toString(
    "utf8",
  );
  expect(runnerText).toContain("public class Runner : MonoBehaviour");
  expect(extracted.files["Assets/Plugins/native.dll"]).toHaveLength(8192);
  expect(extracted.aborted).toEqual([]);
});

test("extract to folder reports per-file progress and supports mid-stream cancel", async ({
  page,
}) => {
  await page.addInitScript(installFakeDirectoryPicker(1));
  await page.goto("/");
  await loadSample(page);

  await page.locator("#extract-folder").click();
  await expect(page.locator("#cancel-extract")).toBeVisible();
  await expect(page.locator("#extract-folder")).toBeDisabled();
  await expect(page.locator("#status")).toContainText("1 of 3 files");

  await page.locator("#cancel-extract").click();
  await page.evaluate(() =>
    (window as unknown as { __releaseExtractGate: () => void }).__releaseExtractGate(),
  );

  await expect(page.locator("#status")).toContainText("Extraction canceled.");
  await expect(page.locator("#cancel-extract")).toHaveCount(0);
  await expect(page.locator("#extract-folder")).toBeEnabled();

  const extracted = await page.evaluate(
    () => (window as unknown as { __extracted: ExtractedRecord }).__extracted,
  );
  const assetFiles = Object.keys(extracted.files).filter((name) => !name.endsWith(".meta"));
  expect(assetFiles).toHaveLength(1);
  expect(extracted.aborted.length).toBe(1);
});
