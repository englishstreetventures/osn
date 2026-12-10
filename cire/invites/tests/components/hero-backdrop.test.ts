import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { createHeroBackdrop } from "../../src/components/hero-backdrop";

describe("createHeroBackdrop", () => {
  it("starts pending and transitions on load/error", () => {
    const { hb, dispose } = createRoot((disposeRoot) => {
      const [src] = createSignal<string | null>("/img?variant=hero-bg");
      return { hb: createHeroBackdrop(src), dispose: disposeRoot };
    });
    expect(hb.state()).toBe("pending");
    hb.onLoad();
    flush();
    expect(hb.state()).toBe("loaded");
    hb.onError();
    flush();
    expect(hb.state()).toBe("error");
    dispose();
  });

  it("re-arms to pending only when the src actually changes", async () => {
    await createRoot(async (dispose) => {
      const [src, setSrc] = createSignal<string | null>("/a");
      const hb = createHeroBackdrop(src);
      await Promise.resolve();
      hb.onLoad();
      setSrc("/a");
      await Promise.resolve();
      expect(hb.state()).toBe("loaded");
      setSrc("/b");
      await Promise.resolve();
      expect(hb.state()).toBe("pending");
      dispose();
    });
  });

  it("shows a new src the browser already holds, which fires no load event", async () => {
    await createRoot(async (dispose) => {
      const [src, setSrc] = createSignal<string | null>("/a");
      const hb = createHeroBackdrop(src);
      const img = { complete: false, naturalWidth: 0 };
      hb.setImgRef(img as HTMLImageElement);
      await Promise.resolve();
      hb.onLoad();
      img.complete = true;
      img.naturalWidth = 100;
      setSrc("/b");
      flush();
      await Promise.resolve();
      flush();
      expect(hb.state()).toBe("loaded");
      dispose();
    });
  });

  it("marks loaded on mount when the ref'd image already completed", async () => {
    await createRoot(async (dispose) => {
      const [src] = createSignal<string | null>("/a");
      const hb = createHeroBackdrop(src);
      hb.setImgRef({ complete: true, naturalWidth: 100 } as HTMLImageElement);
      await Promise.resolve();
      expect(hb.state()).toBe("loaded");
      dispose();
    });
  });

  it("marks error on mount when the ref'd image already failed", async () => {
    await createRoot(async (dispose) => {
      const [src] = createSignal<string | null>("/a");
      const hb = createHeroBackdrop(src);
      hb.setImgRef({ complete: true, naturalWidth: 0 } as HTMLImageElement);
      await Promise.resolve();
      expect(hb.state()).toBe("error");
      dispose();
    });
  });
});
