import { describe, expect, it } from "bun:test";

import { withoutWebpMetadata } from "../../src/lib/webp-metadata";
import { chunksOf, vp8x, WEBP_FLAGS, webpOf } from "../test-helpers/webp";
import type { WebpChunk } from "../test-helpers/webp";

const file = (base64: string) => Uint8Array.fromBase64(base64).buffer;

const LOSSY = file("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA");
const LOSSLESS = file("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==");
const TRANSPARENT = file(
  "UklGRkoAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAwAAAARBxAR/Q9ERP8DAABWUDggGAAAABQBAJ0BKgEAAQAAAP4AAA3AAP7mtQAAAA==",
);
const ANIMATED = file(
  "UklGRlIAAABXRUJQVlA4WAoAAAASAAAAAAAAAAAAQU5JTQYAAAD/////AABBTk1GJgAAAAAAAAAAAAAAAAAAAGQAAABWUDhMDQAAAC8AAAAQBxAREYiI/gcA",
);

const text = (value: string) => Uint8Array.from(new TextEncoder().encode(value));

const METADATA: WebpChunk[] = [
  ["EXIF", text("GPS 33.8688 S, 151.2093 E")],
  ["XMP ", text("<x:xmpmeta/>")],
  ["C2PA", text("manifest")],
];

const cleaned = (source: ArrayBuffer) => {
  const kept = withoutWebpMetadata(source);
  expect(kept).not.toBeNull();
  return kept!;
};

describe("withoutWebpMetadata", () => {
  it.each([
    { kind: "lossy", source: LOSSY },
    { kind: "lossless", source: LOSSLESS },
  ])("keeps the picture of a $kind file and drops the metadata after it", ({ source }) => {
    const { chunks } = chunksOf(source);
    const kept = cleaned(webpOf([...chunks, ...METADATA]));
    expect(new Uint8Array(kept)).toEqual(new Uint8Array(source));
  });

  it("keeps a transparent file's transparency and colour profile, and clears the two metadata bits alone", () => {
    const [, ...picture] = chunksOf(TRANSPARENT).chunks;
    const profile: WebpChunk = ["ICCP", text("odd-sized")];
    const { icc, alpha, exif, xmp } = WEBP_FLAGS;
    const kept = cleaned(
      webpOf([["VP8X", vp8x(icc | alpha | exif | xmp)], profile, ...picture, ...METADATA]),
    );
    expect(chunksOf(kept)).toEqual({
      chunks: [["VP8X", vp8x(icc | alpha)], profile, ...picture],
      sizeIsTrue: true,
    });
  });

  it("refuses an animated file, whose frames are not among the chunks it keeps", () => {
    expect(withoutWebpMetadata(ANIMATED)).toBeNull();
  });

  it("refuses a file cut short anywhere, and bytes that are not WebP", () => {
    for (const whole of [LOSSY, LOSSLESS, TRANSPARENT]) {
      for (let length = 0; length < whole.byteLength; length += 1) {
        expect(withoutWebpMetadata(whole.slice(0, length))).toBeNull();
      }
    }
    expect(withoutWebpMetadata(text("RIFF\0\0\0\0WAVEfmt ").buffer)).toBeNull();
  });

  it.each([0, 1, 2, 3])("refuses a file that says it is %i bytes long", (size) => {
    const lying = LOSSY.slice(0);
    new DataView(lying).setUint32(4, size, true);
    expect(withoutWebpMetadata(lying)).toBeNull();
  });
});
