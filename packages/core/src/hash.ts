import { concatBytes } from "./bytes.js";

/** Bytes hashed per step, and so the memory one content hash needs. */
export const HASH_BLOCK_SIZE = 1024 * 1024;

/**
 * A digest of streamed content that holds one block in memory: SHA-256 over
 * the SHA-256 of each block. Equal content gives equal digests, however the
 * stream is chunked. `block` is scratch space that calls can share.
 */
export async function hashContent(
  parts: AsyncIterable<Uint8Array>,
  block: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const digests: Uint8Array[] = [];
  let filled = 0;
  const digestBlock = async (): Promise<void> => {
    digests.push(new Uint8Array(await crypto.subtle.digest("SHA-256", block.subarray(0, filled))));
    filled = 0;
  };
  for await (const part of parts) {
    for (let offset = 0; offset < part.length;) {
      const count = Math.min(part.length - offset, block.length - filled);
      block.set(part.subarray(offset, offset + count), filled);
      filled += count;
      offset += count;
      if (filled === block.length) {
        await digestBlock();
      }
    }
  }
  if (filled > 0) {
    await digestBlock();
  }
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(concatBytes(digests)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
