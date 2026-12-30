const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const VP8X_BYTES = 10;
const METADATA_BITS = 0x08 | 0x04;

const IMAGE_CHUNKS = new Set(["VP8 ", "VP8L"]);
const KEPT_CHUNKS = new Set(["VP8X", "ALPH", "ICCP", ...IMAGE_CHUNKS]);

/**
 * A still WebP picture with nothing in it but its pixels, transparency and
 * colour profile: the chunks `VP8X`, `VP8 `, `VP8L`, `ALPH` and `ICCP`, in the
 * order they came. EXIF, XMP, C2PA and every chunk it does not know go, and
 * `VP8X` no longer says that EXIF or XMP is there.
 *
 * Null when the bytes are not a whole WebP file, or hold no still picture: an
 * animation keeps its frames in chunks this drops.
 */
export function withoutWebpMetadata(bytes: ArrayBuffer): ArrayBuffer | null {
  if (bytes.byteLength < HEADER_BYTES) return null;
  const view = new DataView(bytes);
  const source = new Uint8Array(bytes);
  const nameAt = (at: number) => String.fromCharCode(...source.subarray(at, at + 4));
  if (nameAt(0) !== "RIFF" || nameAt(8) !== "WEBP") return null;
  const end = CHUNK_HEADER_BYTES + view.getUint32(4, true);
  if (end < HEADER_BYTES || end > bytes.byteLength) return null;

  const out = new Uint8Array(end);
  out.set(source.subarray(0, HEADER_BYTES));
  let written = HEADER_BYTES;
  let pictures = 0;
  let at = HEADER_BYTES;
  while (at < end) {
    if (at + CHUNK_HEADER_BYTES > end) return null;
    const name = nameAt(at);
    const size = view.getUint32(at + 4, true);
    const next = at + CHUNK_HEADER_BYTES + size + (size % 2);
    if (next > end) return null;
    if (KEPT_CHUNKS.has(name)) {
      out.set(source.subarray(at, next), written);
      if (name === "VP8X") {
        if (size < VP8X_BYTES) return null;
        out[written + CHUNK_HEADER_BYTES] = source[at + CHUNK_HEADER_BYTES] & ~METADATA_BITS;
      }
      if (IMAGE_CHUNKS.has(name)) pictures += 1;
      written += next - at;
    }
    at = next;
  }
  if (pictures !== 1) return null;
  new DataView(out.buffer).setUint32(4, written - CHUNK_HEADER_BYTES, true);
  return out.buffer.slice(0, written);
}
