import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";

/** The page ships Inter and Phosphor icons, so it ships their notices too. */
function licences(): Plugin {
  return {
    name: "unpackage-licences",
    generateBundle() {
      for (const path of ["./src/kit/fonts/INTER-LICENSE.txt", "./PHOSPHOR-LICENSE.txt"]) {
        const source = readFileSync(new URL(path, import.meta.url), "utf8");
        this.emitFile({ type: "asset", fileName: path.slice(path.lastIndexOf("/") + 1), source });
      }
    },
  };
}

/** Vite drops blocking="render" from the script it writes into the built page. */
function renderBlocking(): Plugin {
  return {
    name: "unpackage-render-blocking",
    transformIndexHtml: {
      order: "post",
      handler: (html) =>
        html.replace(
          /<script type="module"(?![^>]*\sblocking=)/g,
          '<script blocking="render" type="module"',
        ),
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [
    svelte({ configFile: fileURLToPath(new URL("./svelte.config.js", import.meta.url)) }),
    licences(),
    renderBlocking(),
  ],
  resolve: {
    alias: [
      {
        find: /^@upi\/core$/,
        replacement: fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)),
      },
    ],
  },
  build: {
    outDir: "dist",
    target: "es2022",
  },
});
