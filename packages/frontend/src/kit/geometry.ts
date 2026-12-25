/* sync-kit sha256:135bc4e0321dbb2c97f910a0f91d475f0b4cbcba0014fa5a8dadeba33561ae5e from unity-farm/design/kit/svelte/geometry.ts; edit there, then sync */
// Splitter limits and popup placement, in CSS pixels.

export interface SplitRules {
  /** Smallest and largest size of the pane the splitter sizes. */
  min: number;
  max: number;
  /** What the other side keeps. */
  rest: number;
  /** Width of the splitter itself. */
  bar: number;
}

/** The size allowed in a row of `available` pixels; the pane's own minimum wins when both cannot fit. */
export function clampSize(size: number, available: number, rules: SplitRules): number {
  const max = Math.min(rules.max, available - rules.bar - rules.rest);
  return Math.max(rules.min, Math.min(Math.round(size), max));
}

/** A pane before the splitter grows to the right, one after it to the left. */
export function dragSize(start: number, delta: number, side: "left" | "right"): number {
  return side === "left" ? start + delta : start - delta;
}

export function percent(size: number, available: number): number {
  return available > 0 ? Math.round((size / available) * 100) : 0;
}

export interface Placement {
  left: number;
  top: number;
  maxHeight: number;
}

/** Below the anchor, above it when only that side holds the whole popup, always inside the window. */
export function placePopup(
  anchor: { left: number; top: number; bottom: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
): Placement {
  const gap = 4;
  const edge = 8;
  const left = Math.max(edge, Math.min(anchor.left, view.width - size.width - edge));
  const below = view.height - anchor.bottom - gap - edge;
  const above = anchor.top - gap - edge;
  if (size.height <= below || below >= above) return { left, top: anchor.bottom + gap, maxHeight: below };
  return { left, top: anchor.top - gap - Math.min(size.height, above), maxHeight: above };
}
