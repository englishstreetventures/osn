import { cleanup, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => (path.startsWith("data:") ? path : `https://api.test${path}`),
}));

import { cardOf, openEventsAt, resetEventPage } from "../test-support/event-page";
import { createEventServer, eventRow } from "../test-support/event-server";

function photo(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  canvas.getContext("2d")!.fillRect(0, 0, width, height);
  return canvas.toDataURL("image/png");
}

afterEach(() => {
  cleanup();
  resetEventPage();
});

const PHOTOS = { Upright: [300, 400], Wide: [400, 100] } as const;

async function photosAt(width: number) {
  const events = Object.entries(PHOTOS).map(([name, [w, h]], i) =>
    eventRow({ id: `evt_${i}`, name, sortOrder: i, imageUrl: photo(w, h) }),
  );
  await openEventsAt(createEventServer(events), width, 1200);
  const cards = Object.keys(PHOTOS).map((name) => {
    const card = cardOf(name);
    return { card, image: card.querySelector("img")! };
  });
  await waitFor(() => expect(cards.every(({ image }) => image.naturalWidth > 0)).toBe(true));
  await Promise.all(cards.map(({ image }) => image.decode()));
  return cards.map(({ card, image }) => ({
    card: card.getBoundingClientRect(),
    image: image.getBoundingClientRect(),
  }));
}

describe("a card's photo", () => {
  it("beside the words is as tall as they are, whatever its shape", async () => {
    const [upright, wide] = await photosAt(1024);
    expect(upright!.card.height).toBe(wide!.card.height);
    for (const { card, image } of [upright!, wide!]) {
      expect(image.width).toBe(176);
      expect(Math.abs(image.height - card.height)).toBeLessThanOrEqual(2);
    }
  });

  it.each([
    [390, 128],
    [1800, 160],
  ])("over the words keeps its own height at %ipx", async (width, height) => {
    for (const { card, image } of await photosAt(width)) {
      expect(image.height).toBe(height);
      expect(Math.abs(image.width - card.width)).toBeLessThanOrEqual(2);
    }
  });
});
