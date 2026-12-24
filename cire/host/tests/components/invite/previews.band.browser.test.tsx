import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../src/styles/global.css";

const { served } = vi.hoisted(() => ({ served: { url: "" } }));
vi.mock("../../../src/lib/api", async () => {
  const actual =
    await vi.importActual<typeof import("../../../src/lib/api")>("../../../src/lib/api");
  return { ...actual, apiUrl: () => served.url };
});

import { SectionSample } from "../../../src/components/invite/previews";

const ARTIFACTS = "../../../.vitest/attachments/closing-band";

afterEach(() => {
  cleanup();
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
});

const urls: string[] = [];

async function picture(width: number, height: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#c9a27e";
  ctx.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/png"),
  );
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

function band(width: number, url: string): HTMLImageElement {
  served.url = url;
  render(() => (
    <div style={{ width: `${width}px` }}>
      <SectionSample surface="var(--color-bg)" imageUrl="/closing" body="See you there." />
    </div>
  ));
  return screen.getByAltText("Closing section artwork") as HTMLImageElement;
}

const heightOf = (el: Element) => el.getBoundingClientRect().height;

describe("the closing band's uncropped preview, as laid out", () => {
  it.each([
    [320, 96],
    [120, 67.5],
  ])("holds a %ipx column's box before the image arrives", async (width, height) => {
    await page.viewport(1280, 900);
    const img = band(width, await picture(800, 450));

    expect(img.complete && img.naturalWidth > 0).toBe(false);
    expect(heightOf(img)).toBeCloseTo(height, 0);
    await page.screenshot({ path: `${ARTIFACTS}/reserved-${width}.png` });
  });

  it("takes the image's own shape once it loads", async () => {
    await page.viewport(1280, 900);
    const img = band(320, await picture(800, 200));

    await waitFor(() => expect(img.naturalWidth).toBe(800));
    expect(heightOf(img)).toBeCloseTo(80, 0);
  });
});
