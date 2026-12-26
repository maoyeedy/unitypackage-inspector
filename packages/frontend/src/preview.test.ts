import { expect, test } from "bun:test";
import { previewMime, previewSwap } from "./preview.js";

test("a preview keeps the old picture until the new one is decoded, and frees it after the swap", async () => {
  // [case, steps, what was shown and released, in order]
  const cases: Array<[string, string[], string[]]> = [
    ["decoded in time", ["a", "a ok", "b", "b ok"], ["show a", "show b", "free a"]],
    [
      "slow to decode",
      ["a", "a ok", "b", "late", "b ok"],
      ["show a", "show -", "free a", "show b"],
    ],
    ["passed over", ["a", "b", "b ok", "a ok"], ["show b", "free a"]],
    ["passed over, decoded first", ["a", "b", "a ok", "b ok"], ["free a", "show b"]],
    [
      "cannot be decoded",
      ["a", "a ok", "b", "b fails"],
      ["show a", "show failed", "free a", "free b"],
    ],
    // Switching faster than a slow decode must not keep the old picture up.
    [
      "one wait across quick switches",
      ["a", "a ok", "b", "c", "late"],
      ["show a", "show -", "free a"],
    ],
    ["closed", ["a", "a ok", "b", "close", "b ok"], ["show a", "show -", "free a", "free b"]],
  ];
  for (const [name, steps, expected] of cases) {
    const log: string[] = [];
    let late: (() => void) | null = null;
    const decodes = new Map<string, PromiseWithResolvers<string>>();
    const swap = previewSwap<string>({
      show: (picture) => log.push(`show ${picture ?? "-"}`),
      release: (url) => log.push(`free ${url}`),
      later: (run) => {
        late = run;
        return () => (late = null);
      },
    });
    for (const step of steps) {
      const [url = "", result] = step.split(" ");
      if (step === "close") swap.close();
      else if (step === "late") (late as (() => void) | null)?.();
      else if (result === undefined) {
        const decode = Promise.withResolvers<string>();
        decodes.set(url, decode);
        void swap.want(url, decode.promise);
      } else if (result === "ok") decodes.get(url)?.resolve(url);
      else decodes.get(url)?.reject(new Error("broken"));
      await Bun.sleep(0);
    }
    expect([name, log]).toEqual([name, expected]);
  }
});

test("only PNG and JPEG bytes make a preview", () => {
  const cases: Array<[number[] | undefined, string | undefined]> = [
    [[0x89, 0x50], "image/png"],
    [[0xff, 0xd8], "image/jpeg"],
    [[0x00, 0x00], undefined],
    [undefined, undefined],
  ];
  for (const [bytes, mime] of cases) {
    expect(previewMime(bytes && new Uint8Array(bytes))).toBe(mime);
  }
});
