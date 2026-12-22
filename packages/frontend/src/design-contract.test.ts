import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

/**
 * Executable design contract: the contrast pairs of docs/design.md, computed
 * from the real tokens in tokens.css. Floors are evaluated without rounding:
 * text pairs clear 4.5:1, control boundaries and marks clear 3:1 (WCAG 2.x
 * relative luminance). A ratio recorded in docs/design.md is a minimum across
 * the stated real pairs, not a claim about unrendered states.
 */

const css = readFileSync(fileURLToPath(new URL("./tokens.css", import.meta.url)), "utf8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) {
    throw new Error(`tokens.css is missing the ${selector} block`);
  }
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function tokens(selector: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of block(selector).matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) {
      map.set(name, value.trim());
    }
  }
  return map;
}

const THEMES = [
  ["light", tokens(":root {")],
  ["dark", tokens(':root[data-theme="dark"] {')],
] as const;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex?.[1] !== undefined) {
    const n = hex[1];
    return {
      r: parseInt(n.slice(0, 2), 16),
      g: parseInt(n.slice(2, 4), 16),
      b: parseInt(n.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba = value.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/);
  if (rgba !== null) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  throw new Error(`not a color: ${value}`);
}

function resolve(map: Map<string, string>, ref: string): Rgba {
  const token = map.get(ref);
  return parseColor(token ?? ref);
}

function luminance({ r, g, b }: Rgba): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function composite(fg: Rgba, bg: Rgba): Rgba {
  const mix = (f: number, b: number) => Math.round(f * fg.a + b * (1 - fg.a));
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

/** Text pairs that really render, per docs/design.md. Refs are token names
 * or literal colors. */
const TEXT_PAIRS: Array<{ fg: string; bg: string }> = [
  { fg: "ink", bg: "ground" },
  { fg: "ink", bg: "panel" },
  { fg: "ink", bg: "toolbar" },
  { fg: "ink", bg: "toolbar-checked" },
  { fg: "ink", bg: "raised" },
  { fg: "ink", bg: "well" },
  { fg: "button-ink", bg: "raised" },
  { fg: "button-ink", bg: "raised-hover" },
  { fg: "button-ink", bg: "raised-pressed" },
  { fg: "button-ink", bg: "toolbar-checked" },
  { fg: "muted", bg: "panel" },
  { fg: "muted", bg: "ground" },
  { fg: "error", bg: "panel" },
  { fg: "ok", bg: "panel" },
  { fg: "#ffffff", bg: "selected" },
];

/** Control boundaries and marks that must stay visible (WCAG 1.4.11). */
const GRAPHIC_PAIRS: Array<{ fg: string; bg: string }> = [
  { fg: "focus", bg: "panel" },
  { fg: "focus", bg: "ground" },
  { fg: "control-line", bg: "raised" },
  { fg: "control-line", bg: "raised-hover" },
  { fg: "control-line", bg: "raised-pressed" },
  { fg: "control-line", bg: "panel" },
  { fg: "control-line", bg: "ground" },
  { fg: "control-line", bg: "toolbar" },
  { fg: "control-line", bg: "toolbar-checked" },
  { fg: "scroll-thumb", bg: "panel" },
  { fg: "scroll-thumb", bg: "ground" },
  { fg: "scroll-thumb", bg: "well" },
];

describe("design contract: text contrast", () => {
  test.each(TEXT_PAIRS)("$fg on $bg clears 4.5:1 in both themes", ({ fg, bg }) => {
    for (const [theme, map] of THEMES) {
      const ratio = contrast(resolve(map, fg), resolve(map, bg));
      expect(
        ratio,
        `${theme}: ${fg} on ${bg} measured ${ratio.toFixed(3)}:1`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("muted and ink text clear 4.5:1 on a hovered row in both themes", () => {
    for (const [theme, map] of THEMES) {
      const hover = composite(resolve(map, "hover-row"), resolve(map, "panel"));
      for (const fg of ["muted", "ink"]) {
        const ratio = contrast(resolve(map, fg), hover);
        expect(
          ratio,
          `${theme}: ${fg} on hovered row measured ${ratio.toFixed(3)}:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("design contract: control boundaries and marks", () => {
  test.each(GRAPHIC_PAIRS)("$fg against $bg clears 3:1 in both themes", ({ fg, bg }) => {
    for (const [theme, map] of THEMES) {
      const ratio = contrast(resolve(map, fg), resolve(map, bg));
      expect(
        ratio,
        `${theme}: ${fg} on ${bg} measured ${ratio.toFixed(3)}:1`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

test("every contracted token exists in both themes", () => {
  const refs = new Set([...TEXT_PAIRS, ...GRAPHIC_PAIRS].flatMap((pair) => [pair.fg, pair.bg]));
  for (const [theme, map] of THEMES) {
    for (const ref of refs) {
      if (ref.startsWith("#")) {
        continue;
      }
      expect(map.has(ref), `${theme}: missing --${ref}`).toBe(true);
    }
  }
});
