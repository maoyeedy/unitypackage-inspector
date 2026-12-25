import { buildUnityPackage } from "@upi/core/testing";
import { describe, expect, test } from "bun:test";
import { loadPackage, taskQueue, type LoadOutcome, type PackageFile } from "./loading.js";

/** A file that hands out its bytes in small chunks and notes how far it was read. */
function chunkedFile(data: Uint8Array, chunk = 16) {
  const log = { pulls: 0, canceled: false };
  const file: PackageFile = {
    size: data.length,
    stream: () => {
      let at = 0;
      return new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            log.pulls += 1;
            if (at >= data.length) return controller.close();
            controller.enqueue(data.slice(at, at + chunk));
            at += chunk;
          },
          cancel() {
            log.canceled = true;
          },
        },
        { highWaterMark: 0 },
      );
    },
  };
  return { file, log };
}

const GOOD = buildUnityPackage([
  {
    pathname: "Assets/a.bin",
    guid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    asset: crypto.getRandomValues(new Uint8Array(4096)),
  },
]);

describe("loadPackage", () => {
  test("cancel stops reading the file and is not reported as damage", async () => {
    const { file, log } = chunkedFile(GOOD);
    const controller = new AbortController();
    let pullsAtCancel = 0;
    const outcome = await loadPackage(file, {
      signal: controller.signal,
      onRead: (bytes) => {
        if (bytes < 64 || controller.signal.aborted) return;
        pullsAtCancel = log.pulls;
        controller.abort();
      },
    });
    expect(outcome).toEqual({ status: "canceled" });
    expect(log.canceled).toBe(true);
    expect(log.pulls).toBeLessThanOrEqual(pullsAtCancel + 1);
    expect(log.pulls).toBeLessThan(GOOD.length / 16);
  });

  test("counts the bytes read and reads assets afterwards through the same source", async () => {
    const { file } = chunkedFile(GOOD);
    const seen: number[] = [];
    const outcome = await loadPackage(file, {
      signal: new AbortController().signal,
      onRead: (bytes) => seen.push(bytes),
    });
    expect(seen.at(-1)).toBe(GOOD.length);
    expect(outcome.status).toBe("ready");
    if (outcome.status !== "ready") return;
    const reads = seen.length;
    expect((await outcome.pkg.entries[0]?.readAsset())?.length).toBe(4096);
    expect(seen.length).toBe(reads);
  });

  test("sorts every failure into its screen", async () => {
    const cases: Array<[string, Uint8Array, string]> = [
      ["a text file", new TextEncoder().encode("hello, not a package"), "notunity"],
      ["a cut download", GOOD.slice(0, GOOD.length / 2), "damaged"],
      ["an archive without entries", Bun.gzipSync(new Uint8Array(1024)), "notunity"],
    ];
    for (const [name, data, kind] of cases) {
      const outcome: LoadOutcome = await loadPackage(chunkedFile(data).file, {
        signal: new AbortController().signal,
      });
      expect([name, outcome.status === "failed" && outcome.failure.kind]).toEqual([name, kind]);
    }
  });
});

test("the queue keeps to its limit and runs every task", async () => {
  const queue = taskQueue(2);
  let running = 0;
  let most = 0;
  const done = await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      queue(async () => {
        running += 1;
        most = Math.max(most, running);
        await Bun.sleep(1);
        running -= 1;
        return n;
      }),
    ),
  );
  expect([done, most]).toEqual([[1, 2, 3, 4, 5], 2]);
});
