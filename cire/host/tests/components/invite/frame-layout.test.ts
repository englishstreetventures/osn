import { DEFAULT_FRAME_ID, FRAMES } from "@cire/invite-frames";
import { describe, expect, it } from "vitest";

import { frameLayout, LAYOUTS } from "../../../src/components/invite/frame-layout";

describe("frameLayout", () => {
  it("gives every catalog frame an entry of its own", () => {
    expect(FRAMES.map((f) => f.id).toSorted()).toEqual(Object.keys(LAYOUTS).toSorted());
  });

  it("falls back to the default pack for an unknown or absent id", () => {
    const fallback = frameLayout(DEFAULT_FRAME_ID);
    expect(frameLayout("not-a-frame")).toEqual(fallback);
    expect(frameLayout(null)).toEqual(fallback);
    expect(frameLayout(undefined)).toEqual(fallback);
  });

  it("falls back for PROTOTYPE keys too, which a bare lookup would resolve", () => {
    const fallback = frameLayout(DEFAULT_FRAME_ID);
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(frameLayout(key)).toEqual(fallback);
    }
  });
});
