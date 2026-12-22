/**
 * Dev-only helper for bun test: server-renders a .svelte component to an
 * HTML string without a browser or a Vite build. bun test cannot load
 * .svelte natively, so this compiles the component and its local .svelte
 * dependencies with svelte/compiler, rewrites their relative imports to
 * absolute paths, and imports the result from a temp dir. Pane components
 * keep their @upi/core imports type-only so the temp modules resolve.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Component } from "svelte";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

const SRC_DIR = fileURLToPath(new URL(".", import.meta.url));
const OUT_DIR = mkdtempSync(join(tmpdir(), "upi-svelte-ssr-"));

const modulePaths = new Map<string, Promise<string>>();

function loadModule(fileName: string): Promise<string> {
  const cached = modulePaths.get(fileName);
  if (cached !== undefined) {
    return cached;
  }
  const promise = compileModule(fileName);
  modulePaths.set(fileName, promise);
  return promise;
}

async function compileModule(fileName: string): Promise<string> {
  const sourcePath = join(SRC_DIR, fileName);
  const source = readFileSync(sourcePath, "utf8");
  const { js } = compile(source, { generate: "server", filename: sourcePath });

  // Local .svelte dependencies compile first so their output paths are
  // known. A component may import itself (the recursive tree row); its
  // output path is deterministic, so the self-import needs no recursion.
  const svelteDeps = new Map<string, string>();
  for (const match of js.code.matchAll(/from\s+["'](\.[^"']+\.svelte)["']/g)) {
    const spec = match[1];
    if (spec === undefined) {
      continue;
    }
    const depFile = spec.slice(2);
    const depPath =
      depFile === fileName ? join(OUT_DIR, `${fileName}.mjs`) : await loadModule(depFile);
    svelteDeps.set(depFile, depPath);
  }

  const code = js.code
    .replace(/from\s+["']([^"']+)["']/g, (_match, spec: string) => {
      if (!spec.startsWith(".")) {
        // Bare specifier (svelte internals): resolve from this helper's own
        // module context, where node_modules is reachable -- the temp
        // output cannot resolve it on its own.
        return `from ${JSON.stringify(import.meta.resolve(spec))}`;
      }
      if (spec.endsWith(".svelte")) {
        const depPath = svelteDeps.get(spec.slice(2));
        if (depPath === undefined) {
          throw new Error(`uncompiled svelte dependency: ${spec}`);
        }
        return `from ${JSON.stringify(pathToFileURL(depPath).href)}`;
      }
      // "./format.js" resolves to the TypeScript source next to this file.
      const tsPath = join(SRC_DIR, spec.slice(2).replace(/\.js$/, ".ts"));
      return `from ${JSON.stringify(pathToFileURL(tsPath).href)}`;
    })
    .replace(/import\s+["']([^"'.][^"']*)["']/g, (_match, spec: string) => {
      return `import ${JSON.stringify(import.meta.resolve(spec))}`;
    });

  const outPath = join(OUT_DIR, `${fileName}.mjs`);
  writeFileSync(outPath, code);
  return outPath;
}

/**
 * Server-render one src/ component to its HTML body. `fileName` is relative
 * to src/ ("TreePane.svelte"). Svelte's comment markers and scoping hash
 * classes are normalized away so tests assert semantic structure, not
 * compiler implementation details. Effects do not run on the server, so
 * browser-only behavior (object URLs, focus) is absent from the output.
 */
export async function renderComponent<Props extends Record<string, unknown>>(
  fileName: string,
  props: Props,
): Promise<string> {
  const outPath = await loadModule(fileName);
  const mod = (await import(pathToFileURL(outPath).href)) as { default: Component<Props> };
  const { body } = await render(mod.default, { props });
  return normalize(body);
}

function normalize(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/ class="([^"]*)"/g, (_match, classes: string) => {
      const kept = classes.split(" ").filter((name) => !/^svelte-[a-z0-9]+$/.test(name));
      return kept.length === 0 ? "" : ` class="${kept.join(" ")}"`;
    });
}
