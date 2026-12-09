import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import { EventCard } from "../../src/components/EventCard";
import type { EventSummary } from "../../src/components/types";

const DEFAULT: readonly [number, number] = [414, 896];
const ONE_LINE: readonly [number, number] = [700, 900];
const WRAPPED: readonly [number, number] = [320, 900];
const DESKTOP: readonly [number, number] = [1280, 900];
const REFLOW: readonly [number, number] = [320, 900];

const baseEvent: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const noop = () => {};

function renderCard(withImage: boolean, rsvpClosed = false, responded = false) {
  return render(() => (
    <div class="px-6">
      <div class="max-w-column-xl mx-auto">
        <EventCard
          event={
            withImage ? { ...baseEvent, imageUrl: "/invite/w/event/e/image?v=abc" } : baseEvent
          }
          apiUrl={withImage ? "/api" : undefined}
          onRespond={noop}
          onDetails={noop}
          rsvpClosed={rsvpClosed}
          rsvpClosedNoticeId={rsvpClosed ? "rsvp-notice" : undefined}
          responded={responded}
        />
      </div>
    </div>
  ));
}

function actions(container: HTMLElement) {
  const buttons = [...container.querySelectorAll("button")];
  const details = buttons.find((b) => b.textContent === "Event details")!;
  const respond = buttons.find((b) => b !== details)!;
  return {
    respondEl: respond,
    details: details.getBoundingClientRect(),
    respond: respond.getBoundingClientRect(),
    rowWidth: Math.round(details.parentElement!.getBoundingClientRect().width),
  };
}

function label(respond: HTMLElement) {
  return respond.querySelector("span.relative") as HTMLElement;
}

afterEach(async () => {
  cleanup();
  await page.viewport(...DEFAULT);
});

describe("the event card's two actions, as painted", () => {
  it("puts Event details on the left when they share a line", async () => {
    await page.viewport(...ONE_LINE);
    const { container } = renderCard(false);
    await document.fonts.ready;

    const { details, respond, rowWidth } = actions(container);
    expect(details.top, `the row wrapped at ${rowWidth}px — this case wants one line`).toBe(
      respond.top,
    );
    expect(details.right).toBeLessThanOrEqual(respond.left);
  });

  it("puts Event details on the left when they share a line, in the two-column desktop card", async () => {
    await page.viewport(...DESKTOP);
    const { container } = renderCard(true);
    await document.fonts.ready;

    const { details, respond, rowWidth } = actions(container);
    expect(details.top, `the row wrapped at ${rowWidth}px — this case wants one line`).toBe(
      respond.top,
    );
    expect(details.right).toBeLessThanOrEqual(respond.left);
  });

  it("puts Event details on the line above when the row wraps", async () => {
    await page.viewport(...WRAPPED);
    const { container } = renderCard(false, false, true);
    await document.fonts.ready;

    const { details, respond, rowWidth } = actions(container);
    expect(
      details.top,
      `the row no longer wraps at ${rowWidth}px — this case wants two lines`,
    ).not.toBe(respond.top);
    expect(details.bottom).toBeLessThanOrEqual(respond.top);
  });
});

describe("the answer button at the Reflow floor", () => {
  it.each([
    { name: "Respond", closed: false, responded: false },
    { name: "RSVP given", closed: true, responded: true },
  ])(
    "shows the whole of $name at 320px inside the section's padding",
    async ({ closed, responded }) => {
      await page.viewport(...REFLOW);
      const { container } = renderCard(false, closed, responded);
      await document.fonts.ready;

      const { respondEl, respond, rowWidth } = actions(container);
      const text = label(respondEl);

      expect(
        text.scrollWidth,
        `"${text.textContent}" overflows its ${Math.round(text.clientWidth)}px label box — button ${Math.round(respond.width)}px in a ${rowWidth}px row`,
      ).toBeLessThanOrEqual(text.clientWidth);
    },
  );

  it("keeps the RSVPs-closed badge inside the card beside a long event name at 320px", async () => {
    await page.viewport(...REFLOW);
    const { container } = render(() => (
      <div class="px-6">
        <div class="max-w-column-xl mx-auto">
          <EventCard
            event={{ ...baseEvent, name: "Sangeet and Garba Night" }}
            onRespond={noop}
            onDetails={noop}
            rsvpClosed
            rsvpClosedNoticeId="rsvp-notice"
            responded
          />
        </div>
      </div>
    ));
    await document.fonts.ready;

    const article = container.querySelector("article")!.getBoundingClientRect();
    const badge = [...container.querySelectorAll("span")]
      .find((s) => s.textContent === "RSVPs closed")!
      .getBoundingClientRect();
    expect(badge.right).toBeLessThanOrEqual(article.right);
    expect(badge.left).toBeGreaterThanOrEqual(article.left);
    expect(badge.width).toBeGreaterThan(0);
    expect(badge.height).toBeLessThan(30);
  });

  it("keeps the answer button inside the card beside a link in the description and a one-word venue", async () => {
    await page.viewport(390, 900);
    const { container } = render(() => (
      <div class="px-6">
        <div class="max-w-column-xl mx-auto">
          <EventCard
            event={{
              ...baseEvent,
              venueName: "Thegrandoldboathousebytheharbourfrontmarina",
              description:
                "Shuttle times: https://maps.app.goo.gl/q4Zt9XaBcDeFgHiJkLmNoPqRsTuVwXyZ12345",
            }}
            onRespond={noop}
            onDetails={noop}
          />
        </div>
      </div>
    ));
    await document.fonts.ready;

    const article = container.querySelector("article")!.getBoundingClientRect();
    const { respond } = actions(container);
    expect(respond.right).toBeLessThanOrEqual(article.right);
    for (const p of container.querySelectorAll("p")) {
      expect({ text: p.textContent, fits: p.scrollWidth <= p.clientWidth }).toMatchObject({
        fits: true,
      });
    }
  });

  it("still clips the confirmation fill to the button's rounded box", async () => {
    await page.viewport(...REFLOW);
    const { container } = renderCard(false);
    await document.fonts.ready;

    const { respondEl } = actions(container);
    const style = getComputedStyle(respondEl);

    expect(style.overflow).toBe("clip");
    expect(style.borderRadius).not.toBe("0px");
  });
});
