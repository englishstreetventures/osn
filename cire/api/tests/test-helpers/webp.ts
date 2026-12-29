/** One RIFF chunk: its four-letter name and its payload, without the padding byte. */
export type WebpChunk = readonly [name: string, payload: Uint8Array];

const ascii = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

const u32 = (value: number) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
};

const joined = (parts: readonly Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
};

/** The WebP file that holds `chunks`, each odd one padded to an even length. */
export function webpOf(chunks: readonly WebpChunk[]): ArrayBuffer {
  const body = joined(
    chunks.flatMap(([name, payload]) => [
      ascii(name),
      u32(payload.byteLength),
      payload,
      new Uint8Array(payload.byteLength % 2),
    ]),
  );
  return joined([ascii("RIFF"), u32(body.byteLength + 4), ascii("WEBP"), body]).buffer;
}

/** The chunks of a WebP file, and whether its RIFF size is the file's own. */
export function chunksOf(file: ArrayBuffer): { chunks: WebpChunk[]; sizeIsTrue: boolean } {
  const view = new DataView(file);
  const chunks: WebpChunk[] = [];
  let at = 12;
  while (at < file.byteLength) {
    const name = new TextDecoder("latin1").decode(new Uint8Array(file, at, 4));
    const size = view.getUint32(at + 4, true);
    chunks.push([name, new Uint8Array(file, at + 8, size)]);
    at += 8 + size + (size % 2);
  }
  return {
    chunks,
    sizeIsTrue: at === file.byteLength && view.getUint32(4, true) === file.byteLength - 8,
  };
}

/** A `VP8X` payload for a one-pixel picture with these feature bits set. */
export function vp8x(flags: number): Uint8Array {
  const payload = new Uint8Array(10);
  payload[0] = flags;
  return payload;
}

/** The feature bits of a `VP8X` payload. */
export const WEBP_FLAGS = { icc: 0x20, alpha: 0x10, exif: 0x08, xmp: 0x04, animation: 0x02 };
