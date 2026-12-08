import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import { EventSheet } from "../../src/components/EventSheet";
import type { EventSummary } from "../../src/components/types";

const ORDINARY = "Level 3, 45 Wentworth Avenue, Surry Hills NSW 2010";

const FULL = "The Grand Ballroom, Curzon Hall, 53 Agincourt Road, Marsfield NSW 2122, Australia";

const UNBOUNDED = `${FULL}, ${FULL}, ${FULL}, ${FULL}`;

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: ORDINARY,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

async function open(width: number, address: string = ORDINARY) {
  await page.viewport(width, 900);

  const view = render(() => (
    <EventSheet
      event={{ ...event, address }}
      panel="details"
      siteUrl="https://invite.test/abc-123"
      members={[]}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));

  const panel = document.querySelector("dialog") as HTMLElement;
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished));
  await document.fonts.ready;

  expect(document.querySelector("iframe"), "expected the drawn-card branch").toBeNull();

  const addressEl = view.getByText(address);
  const trigger = view.getByRole("button", { name: "Open in maps" });
  const row = addressEl.closest("dd") as HTMLElement;
  return { address: addressEl, trigger, row };
}

function lineCount(el: HTMLElement): number {
  return el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight);
}

describe.each([320, 768, 1440])("the venue address at %ipx", (width) => {
  afterEach(cleanup);

  it("shows an ordinary address in full", async () => {
    const { address } = await open(width, ORDINARY);

    expect(address.scrollHeight).toBeLessThanOrEqual(address.clientHeight + 1);
    expect(address.scrollWidth).toBeLessThanOrEqual(address.clientWidth + 1);
  });

  it("shows a full address, down to its country, in full", async () => {
    const { address } = await open(width, FULL);

    expect(address.scrollHeight).toBeLessThanOrEqual(address.clientHeight + 1);
    expect(address.scrollWidth).toBeLessThanOrEqual(address.clientWidth + 1);
  });

  it("is laid out to wrap rather than to run on one line", async () => {
    const { address } = await open(width, ORDINARY);

    expect(getComputedStyle(address).whiteSpace).not.toBe("nowrap");
  });

  it("puts Open in maps under the address, inside the row, at a 44px target", async () => {
    const { address, trigger, row } = await open(width, FULL);

    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
    const rowBox = row.getBoundingClientRect();
    const linkBox = trigger.getBoundingClientRect();
    expect(linkBox.top).toBeGreaterThanOrEqual(address.getBoundingClientRect().bottom);
    expect(linkBox.left).toBeGreaterThanOrEqual(rowBox.left - 1);
    expect(linkBox.right).toBeLessThanOrEqual(rowBox.right + 1);
    expect(linkBox.height).toBeGreaterThanOrEqual(44);
  });
});

describe("the venue address in the narrowest column", () => {
  afterEach(cleanup);

  it("genuinely wraps at 320px rather than happening to fit", async () => {
    const { address } = await open(320, ORDINARY);

    expect(lineCount(address)).toBeGreaterThan(1.5);
  });

  it("bounds an address of unlimited length at four lines", async () => {
    const { address } = await open(320, UNBOUNDED);

    expect(lineCount(address)).toBeCloseTo(4, 1);
    expect(address.scrollHeight).toBeGreaterThan(address.clientHeight + 1);
  });
});

describe("Open in maps with one place to go", () => {
  afterEach(cleanup);

  it("is a link out at a 44px target, underlined at rest", async () => {
    await page.viewport(320, 900);
    const view = render(() => (
      <EventSheet
        event={{ ...event, address: null, mapsUrl: "https://maps.app.goo.gl/q4Zt9XaBcDeF" }}
        panel="details"
        siteUrl="https://invite.test/abc-123"
        members={[]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    const panel = document.querySelector("dialog") as HTMLElement;
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished));
    await document.fonts.ready;

    const link = view.getByRole("link", { name: "Open in maps" });
    expect({
      height: link.getBoundingClientRect().height >= 44,
      line: getComputedStyle(link).textDecorationLine,
    }).toEqual({ height: true, line: "underline" });
  });
});
