import { cleanup, render } from "@tools/solid-testing";
import { afterEach, expect, it } from "vitest";
import { commands, page } from "vitest/browser";

import { EventCard } from "../../src/components/EventCard";
import { GiftRegistryTeaser } from "../../src/components/gift-registry/GiftRegistryTeaser";
import { InviteClosing } from "../../src/components/InviteClosing";
import type { EventSummary } from "../../src/components/types";

import "../../src/styles/page.css";

const serveImages = (commands as unknown as { serveImages: () => Promise<void> }).serveImages;

const API = "https://images.test";

const SHOTS = "../../../../e2e-artifacts/cire-invites/failed-image";

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 1400 },
  { name: "390", width: 390, height: 1600 },
] as const;

const EVENT: EventSummary = {
  id: "9f7a2c14-1b3d-4e5f-8a01-000000000001",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane, Strathfield",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: "/missing/event/9f7a2c14/image?v=1",
};

const CROP = { x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1200, natH: 800 };

const noop = () => {};

async function until(done: () => boolean, ms: number): Promise<void> {
  const start = performance.now();
  while (!done()) {
    if (performance.now() - start > ms) return;
    await new Promise((r) => requestAnimationFrame(r));
  }
}

afterEach(cleanup);

for (const viewport of VIEWPORTS) {
  it(`drops every frame round an image that fails to load, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    await serveImages();
    const api = API;
    const { container } = render(() => (
      <div class="flex flex-col gap-8 px-6" style={{ "padding-block": "2rem" }}>
        <EventCard
          event={EVENT}
          apiUrl={api}
          orientation="norm"
          onRespond={noop}
          onDetails={noop}
        />
        <EventCard
          event={{ ...EVENT, name: "Sangeet", imageCrop: CROP }}
          apiUrl={api}
          orientation="alt"
          onRespond={noop}
          onDetails={noop}
        />
        <InviteClosing
          apiUrl={api}
          imageUrl="/missing/image/footer?v=1"
          imageCrop={CROP}
          message="No boxed gifts, please. Your company is the gift."
        />
      </div>
    ));

    const frames = () =>
      container.querySelectorAll("article img:not([data-image-probe]), article [role='img']")
        .length +
      [...(container.querySelector("[data-invite-closing]")?.children ?? [])].filter(
        (child) => !child.querySelector("p"),
      ).length;
    await until(() => frames() === 0, 3000);
    await page.screenshot({
      path: `${SHOTS}/cards-and-closing-${viewport.name}.png`,
      element: container.firstElementChild as HTMLElement,
    });

    expect(frames()).toBe(0);
    for (const grid of container.querySelectorAll<HTMLElement>("[data-has-image]")) {
      expect(grid.dataset.hasImage).toBe("false");
    }
    expect(container.querySelector("[data-invite-closing]")?.textContent).toContain(
      "No boxed gifts",
    );
  });
}

const giftBand = (previewImageNames: string[], headline = "Our gift list") => (
  <GiftRegistryTeaser
    apiUrl={API}
    slug="anita-and-ben"
    summary={{ headline, message: null, intro: null, previewImageNames }}
  />
);

for (const viewport of VIEWPORTS) {
  it(`keeps no place in the gift band for a picture that fails, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    await serveImages();
    const { container } = render(() =>
      giftBand(["registry-a", "missing-b", "registry-c", "registry-d"]),
    );
    const names = () =>
      [...container.querySelectorAll<HTMLImageElement>("[data-gift-teaser-preview] li img")].map(
        (img) => new URL(img.src).pathname.split("/").at(-1),
      );
    await until(() => names().length === 3, 3000);
    await page.screenshot({
      path: `${SHOTS}/gift-band-${viewport.name}.png`,
      element: container.firstElementChild as HTMLElement,
    });
    expect(names()).toEqual(["registry-a", "registry-c", "registry-d"]);
    for (const tile of container.querySelectorAll("[data-gift-teaser-preview] li")) {
      expect(tile.getBoundingClientRect().width).toBeGreaterThan(0);
    }
  });
}

it("drops the gift band's row once no picture in it loads", async () => {
  await serveImages();
  const { container } = render(() => giftBand(["missing-a", "missing-b"]));
  await until(() => container.querySelector("[data-gift-teaser-preview]") === null, 3000);
  expect(container.querySelector("[data-gift-teaser-preview]")).toBeNull();
  expect(container.querySelector("[data-gift-teaser-link]")).not.toBeNull();
});

it("wraps a long unbroken gift list headline inside a 320px screen", async () => {
  await page.viewport(320, 900);
  const { container } = render(() => giftBand([], "Hochzeitsgeschenkewunschlistenverzeichnis"));
  await document.fonts.ready;
  const heading = container.querySelector("h2")!;
  expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});

it("keeps the frame of a cropped image that loads, and lets its probe go", async () => {
  await serveImages();
  const { container } = render(() => (
    <EventCard
      event={{ ...EVENT, imageUrl: "/event/9f7a2c14/image?v=1", imageCrop: CROP }}
      apiUrl={API}
      onRespond={noop}
      onDetails={noop}
    />
  ));
  await until(() => container.querySelector("[data-image-probe]") === null, 3000);

  expect(container.querySelector("[data-image-probe]")).toBeNull();
  expect(container.querySelector("[role='img']")).not.toBeNull();
  expect((container.querySelector("[data-has-image]") as HTMLElement).dataset.hasImage).toBe(
    "true",
  );
});
