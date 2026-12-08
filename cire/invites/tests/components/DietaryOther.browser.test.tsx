import { cleanup, fireEvent, render, screen, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import { EventSheet } from "../../src/components/EventSheet";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";

const NARROW: readonly [number, number] = [414, 896];

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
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

const priya: FamilyMember = {
  guestId: "guest-priya",
  firstName: "Priya",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

afterEach(async () => {
  cleanup();
  await page.viewport(...NARROW);
});

function mount(existingRsvps?: readonly RsvpSummary[]) {
  const utils = render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={[priya]}
      existingRsvps={existingRsvps}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));
  const fieldset = screen.getByRole("group", { name: /priya sharma/i }) as HTMLElement;
  return { ...utils, fieldset };
}

function trackOf(fieldset: HTMLElement): HTMLElement {
  const label = within(fieldset).getByText(/anything else/i);
  const wrapper = label.closest("div.grid");
  if (!wrapper) throw new Error("no Reveal wrapper around the Anything else field");
  return wrapper as HTMLElement;
}

async function settle() {
  await new Promise(requestAnimationFrame);
  const panel = document.querySelector("dialog") as HTMLElement;
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished));
}

describe("the Anything else field", () => {
  it("opens on a transition when Other is ticked", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = mount();
    fireEvent.click(within(fieldset).getByText("Attending"));
    await settle();

    expect(within(fieldset).queryByText(/anything else/i)).toBeNull();

    (within(fieldset).getByText("Other").closest("label") as HTMLElement).click();
    await new Promise(requestAnimationFrame);

    const track = trackOf(fieldset);
    const running = track.getAnimations();
    expect(running.length).toBeGreaterThan(0);
    expect(
      running.some((a) => (a as CSSTransition).transitionProperty === "grid-template-rows"),
    ).toBe(true);
    const midway = track.getBoundingClientRect().height;

    await Promise.allSettled(running.map((a) => a.finished));
    const open = track.getBoundingClientRect().height;
    expect(open).toBeGreaterThan(midway);
    expect(within(fieldset).getByPlaceholderText(/no onion/i)).toBeTruthy();
  });

  it("clips the collapsing box on both axes, so it is not a scroll container", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = mount();
    fireEvent.click(within(fieldset).getByText("Attending"));
    await settle();
    (within(fieldset).getByText("Other").closest("label") as HTMLElement).click();
    await new Promise(requestAnimationFrame);

    const style = window.getComputedStyle(trackOf(fieldset));
    expect([style.overflowX, style.overflowY]).toEqual(["clip", "clip"]);
  });

  it("is simply open, with no animation, for a reply that already has prose", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = mount([
      {
        guestId: priya.guestId,
        eventId: event.id,
        status: "attending",
        dietary: "no onion or garlic",
        dietaryPresets: [],
        dietaryConsentCurrent: true,
      },
    ]);
    await new Promise(requestAnimationFrame);

    const track = trackOf(fieldset);
    expect(
      track
        .getAnimations()
        .some((a) => (a as CSSTransition).transitionProperty === "grid-template-rows"),
    ).toBe(false);
    expect(track.getBoundingClientRect().height).toBeGreaterThan(0);
    expect((within(fieldset).getByPlaceholderText(/no onion/i) as HTMLInputElement).value).toBe(
      "no onion or garlic",
    );
  });

  it("removes the field at once when Other is unticked", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = mount();
    fireEvent.click(within(fieldset).getByText("Attending"));
    await settle();

    const other = within(fieldset).getByText("Other").closest("label") as HTMLElement;
    other.click();
    await new Promise(requestAnimationFrame);
    expect(within(fieldset).queryByPlaceholderText(/no onion/i)).toBeTruthy();

    other.click();
    await new Promise(requestAnimationFrame);
    expect(within(fieldset).queryByPlaceholderText(/no onion/i)).toBeNull();
  });
});
