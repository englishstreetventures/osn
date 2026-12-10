import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@cire/waves/distortion", () => {
  throw new Error("module refused");
});

import {
  createNarrowPreview,
  type NarrowPreview,
} from "../../../src/components/invite/NarrowPreview";

let dispose = () => {};

afterEach(() => {
  dispose();
  dispose = () => {};
});

function distortionPreview(): NarrowPreview {
  return createRoot((done) => {
    dispose = done;
    return createNarrowPreview({
      kind: "distortion",
      previewable: () => true,
      place: () => "hero",
    });
  });
}

describe("createNarrowPreview", () => {
  it("opens the bare frame on Distortion's page when its module was refused", async () => {
    const preview = distortionPreview();
    flush();
    await vi.dynamicImportSettled();
    flush();
    expect(preview.distortion()).toBeNull();

    preview.toggle();
    await Promise.resolve();
    flush();

    expect(preview.mounted()).toBe(true);
    expect(preview.away()).toBe(true);
    expect(preview.revealed()).toBe(true);
  });
});
