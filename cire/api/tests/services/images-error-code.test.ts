import { describe, expect, it } from "bun:test";

import { Effect } from "effect";

import { readBoundedBytes } from "../../src/lib/webhook-body";
import {
  imagesErrorCode,
  imagesRefusal,
  transformAsset,
} from "../../src/services/invite-image-transform";
import type { ImageTransformHandle } from "../../src/services/invite-image-transform";

describe("what the Images binding refused", () => {
  it.each([
    { cause: undefined },
    { cause: null },
    { cause: "9412" },
    { cause: 9412 },
    { cause: new Error("no answer") },
    { cause: { code: "9412" } },
  ])("reads no code in $cause", ({ cause }) => {
    expect(imagesErrorCode(cause)).toBeNull();
    expect(imagesRefusal(cause)).toBeNull();
  });

  it("reads the code of the binding's own error", () => {
    expect(imagesErrorCode({ code: 9412 })).toBe(9412);
    expect(imagesRefusal({ code: 9412 })).toBe("not_a_picture");
  });
});

it("leaves an animated picture animated unless a still one is asked for", async () => {
  const asked: unknown[] = [];
  const handle: ImageTransformHandle = {
    transform: () => handle,
    output: (options) => {
      asked.push(options);
      return Promise.resolve({
        response: () => new Response("made"),
        contentType: () => options.format,
      });
    },
  };
  const original = { bytes: new ArrayBuffer(4), contentType: "image/webp" };
  await Effect.runPromise(transformAsset({ input: () => handle }, original, "card", "image/webp"));
  expect(asked).toEqual([{ format: "image/webp", quality: 82 }]);
});

it("reads no bytes from a request with no body", async () => {
  const bytes = await readBoundedBytes(new Request("http://localhost/", { method: "POST" }), 16);
  expect(bytes?.byteLength).toBe(0);
});
