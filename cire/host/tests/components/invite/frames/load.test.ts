import { DEFAULT_FRAME_ID, FRAMES } from "@cire/invite-frames";
import { expect, it, vi } from "vitest";

import classic from "../../../../src/components/invite/frames/classic/preview";
import { FRAME_DRAWINGS, FRAME_PREVIEWS } from "../../../../src/components/invite/frames/gallery";
import { loadFrameDrawing, loadFramePreview } from "../../../../src/components/invite/frames/load";

const ids = FRAMES.map((frame) => frame.id);

it("L1: every frame in the catalog has a preview and a drawing of its own", async () => {
  expect(Object.keys(FRAME_DRAWINGS).toSorted()).toEqual(ids.toSorted());
  expect([DEFAULT_FRAME_ID, ...Object.keys(FRAME_PREVIEWS)].toSorted()).toEqual(ids.toSorted());
  const previews = await Promise.all(ids.map((id) => loadFramePreview(id)));
  const drawings = await Promise.all(ids.map((id) => loadFrameDrawing(id)));
  expect(new Set(previews).size).toBe(ids.length);
  expect(new Set(drawings).size).toBe(ids.length);
  expect(previews[ids.indexOf(DEFAULT_FRAME_ID)]).toBe(classic);
});

it.each(["not-a-frame", "", "constructor", "toString", "__proto__"])(
  "L2, L3: the id %j gets the default frame's preview and drawing",
  async (id) => {
    expect(await loadFramePreview(id)).toBe(classic);
    expect(await loadFrameDrawing(id)).toBe(FRAME_DRAWINGS[DEFAULT_FRAME_ID]);
  },
);

it("L4: asks for the gallery again after it failed to load", async () => {
  const path = "../../../../src/components/invite/frames/gallery";
  const gallery = vi.fn(async () => ({ FRAME_PREVIEWS, FRAME_DRAWINGS }));
  gallery.mockRejectedValueOnce(new Error("the file is gone"));
  vi.resetModules();
  vi.doMock(path, gallery);
  try {
    const load = await import("../../../../src/components/invite/frames/load");
    await expect(load.loadFramePreview("gala")).rejects.toThrow("error when mocking a module");
    expect(await load.loadFramePreview("gala")).toBe(await loadFramePreview("gala"));
    expect(await load.loadFrameDrawing("gala")).toBe(FRAME_DRAWINGS.gala);
    expect(gallery).toHaveBeenCalledTimes(2);
  } finally {
    vi.doUnmock(path);
    vi.resetModules();
  }
});
