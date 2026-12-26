/** The picture preview: what bytes can be shown, and how one picture replaces another. */

/** A decode slower than this leaves the box empty: the old picture is not the new name's. */
const PATIENCE_MS = 150;

/** Preview bytes sniff to a mime; anything unrecognized gets no preview. */
export function previewMime(preview: Uint8Array | undefined): string | undefined {
  if (preview?.[0] === 0x89 && preview[1] === 0x50) return "image/png";
  if (preview?.[0] === 0xff && preview[1] === 0xd8) return "image/jpeg";
  return undefined;
}

interface PreviewIo<P> {
  /** Puts a decoded picture in the box, the note for one that cannot be decoded, or nothing. */
  show: (picture: P | "failed" | null) => void;
  release: (url: string) => void;
  /** Runs `run` after `ms`; returns what cancels it. */
  later: (run: () => void, ms: number) => () => void;
}

/**
 * Swaps pictures in one step: the old one stays until the new one is decoded, only the last one
 * asked for is shown, and a URL is released once its picture is off the screen.
 */
export function previewSwap<P>(io: PreviewIo<P>) {
  let held: string | undefined;
  let asked = 0;
  // One wait for all the pictures asked for since the last one shown.
  let cancelWait: (() => void) | undefined;

  function put(picture: P | "failed" | null, url?: string): void {
    const old = held;
    held = url;
    io.show(picture);
    if (old !== undefined) io.release(old);
  }

  function stopWaiting(): void {
    cancelWait?.();
    cancelWait = undefined;
  }

  return {
    async want(url: string, decoded: Promise<P>): Promise<void> {
      const mine = ++asked;
      cancelWait ??= io.later(() => put(null), PATIENCE_MS);
      let picture: P | "failed";
      try {
        picture = await decoded;
      } catch {
        picture = "failed";
      }
      if (mine !== asked) {
        io.release(url);
        return;
      }
      stopWaiting();
      // A URL that did not decode has no picture to keep it for.
      put(picture, picture === "failed" ? undefined : url);
      if (picture === "failed") io.release(url);
    },
    close(): void {
      asked++;
      stopWaiting();
      put(null);
    },
  };
}
