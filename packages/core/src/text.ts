const decoder = new TextDecoder();

export function decodeUtf8(data: Uint8Array): string {
  return decoder.decode(data);
}

export function encodeAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes[i] = code & 0xff;
  }
  return bytes;
}
