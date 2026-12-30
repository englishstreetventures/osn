import { describe, expect, it } from "bun:test";

import { withoutWebpMetadata } from "../../src/lib/webp-metadata";
import { webpOf } from "../test-helpers/webp";

const text = (value: string) => Uint8Array.from(new TextEncoder().encode(value));
const PICTURE = ["VP8 ", text("a lossy picture.")] as const;
const WHOLE = webpOf([PICTURE]);

const changed = (change: (bytes: Uint8Array, view: DataView) => void, extra = 0) => {
  const bytes = new Uint8Array(WHOLE.byteLength + extra);
  bytes.set(new Uint8Array(WHOLE));
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.byteLength - 8, true);
  change(bytes, view);
  return bytes.buffer;
};

describe("withoutWebpMetadata, on a file whose sizes or names are wrong", () => {
  it("takes the file those changes are made to", () => {
    expect(new Uint8Array(withoutWebpMetadata(changed(() => undefined))!)).toEqual(
      new Uint8Array(WHOLE),
    );
  });

  it("refuses a file of chunks that is no RIFF, or a RIFF of another kind", () => {
    expect(withoutWebpMetadata(changed((bytes) => bytes.set(text("RIFX"), 0)))).toBeNull();
    expect(withoutWebpMetadata(changed((bytes) => bytes.set(text("WAVE"), 8)))).toBeNull();
  });

  it("refuses a file that ends inside a chunk's name or size", () => {
    expect(withoutWebpMetadata(changed(() => undefined, 3))).toBeNull();
    expect(withoutWebpMetadata(changed(() => undefined, 6))).toBeNull();
  });

  it("refuses a chunk that says it is longer than the file", () => {
    expect(
      withoutWebpMetadata(changed((_, view) => view.setUint32(16, PICTURE[1].length + 2, true))),
    ).toBeNull();
  });

  it("refuses a header chunk too short to hold what it says", () => {
    expect(withoutWebpMetadata(webpOf([["VP8X", new Uint8Array(4)], PICTURE]))).toBeNull();
  });

  it("drops an empty chunk at the end of the file", () => {
    const kept = withoutWebpMetadata(webpOf([PICTURE, ["EXIF", new Uint8Array(0)]]));
    expect(new Uint8Array(kept!)).toEqual(new Uint8Array(WHOLE));
  });
});
