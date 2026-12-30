import { describe, expect, it } from "bun:test";

import { readBoundedBytes } from "../../src/lib/webhook-body";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";

const CHUNK = new Uint8Array(1_000).fill(7);

const upload = (chunks: number, headers: Record<string, string>, tail?: Uint8Array) => {
  const { body, seen } = countedStream(CHUNK, chunks, tail);
  return { request: new Request("http://localhost/photo", streamedInit(body, headers)), seen };
};

describe("readBoundedBytes", () => {
  it.each([
    { length: "no length", headers: {} as Record<string, string> },
    { length: "a length shorter than the body", headers: { "content-length": "10" } },
  ])("stops at the limit and cancels the rest of a body that declares $length", async (sent) => {
    const { request, seen } = upload(100, sent.headers);
    expect(await readBoundedBytes(request, 3_000)).toBeNull();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThanOrEqual(6);
  });

  it("answers every byte of a body on the limit, in order, and refuses one byte more", async () => {
    const bytes = await readBoundedBytes(upload(2, {}, Uint8Array.of(1, 2, 3)).request, 2_003);
    expect(bytes).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(bytes!)).toEqual(Uint8Array.of(...CHUNK, ...CHUNK, 1, 2, 3));
    const over = upload(2, {}, Uint8Array.of(1, 2, 3, 4)).request;
    expect(await readBoundedBytes(over, 2_003)).toBeNull();
  });
});
