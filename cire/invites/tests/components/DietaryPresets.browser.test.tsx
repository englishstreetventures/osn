import { cleanup, fireEvent, render, screen, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import { EventSheet } from "../../src/components/EventSheet";
import type { EventSummary, FamilyMember } from "../../src/components/types";

const WIDE: readonly [number, number] = [1024, 900];
const DESKTOP: readonly [number, number] = [1440, 900];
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

const household: FamilyMember[] = [
  priya,
  ...["Ravi", "Anita", "Dev", "Meera", "Arjun", "Kavya", "Rohit"].map((firstName, i) => ({
    guestId: `guest-${i}`,
    firstName,
    lastName: "Sharma",
    nickname: null,
    eventIds: ["event-1"],
  })),
];

afterEach(async () => {
  cleanup();
  await page.viewport(...NARROW);
});

function openAttending(members: readonly FamilyMember[] = [priya]) {
  const utils = render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={members}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));
  const fieldset = screen.getByRole("group", { name: /priya sharma/i }) as HTMLElement;
  fireEvent.click(within(fieldset).getByText("Attending"));
  return { ...utils, fieldset };
}

async function settle() {
  await new Promise(requestAnimationFrame);
  const panel = document.querySelector("dialog") as HTMLElement;
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished));
}

async function scrollTrackToEnd(fieldset: HTMLElement) {
  const group = within(fieldset).getByRole("group", { name: /dietary requirements/i });
  const track = group.firstElementChild as HTMLElement;
  track.scrollLeft = track.scrollWidth;
  await new Promise(requestAnimationFrame);
  expect(track.scrollLeft).toBeGreaterThan(0);
  return track;
}

describe("dietary picker, in the sheet", () => {
  it("shows the presets inline on a phone, with no control to open first", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = openAttending();
    expect(within(fieldset).getAllByRole("checkbox").length).toBeGreaterThan(0);
    expect(
      within(fieldset).queryByRole("button", { name: /add dietary requirements/i }),
    ).toBeNull();
  });

  it("scrolls the preset track sideways without moving the sheet", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = openAttending();
    const group = within(fieldset).getByRole("group", { name: /dietary requirements/i });
    const track = group.firstElementChild as HTMLElement;
    expect(track.scrollWidth).toBeGreaterThan(track.clientWidth);
    expect(group.clientWidth).toBeLessThanOrEqual(window.innerWidth);
  });
});

describe("from `md:`, the pills wrap", () => {
  for (const [name, size] of [
    ["1024px", WIDE],
    ["1440px", DESKTOP],
  ] as const) {
    it(`flows the pills into rows inside the same 480px sheet, with nothing to scroll sideways, at ${name}`, async () => {
      await page.viewport(...size);
      const { fieldset } = openAttending();
      await settle();

      const dialog = document.querySelector("dialog") as HTMLElement;
      expect(dialog.getBoundingClientRect().width).toBe(480);

      const group = within(fieldset).getByRole("group", { name: /dietary requirements/i });
      const track = group.firstElementChild as HTMLElement;
      expect(track.scrollWidth).toBeLessThanOrEqual(track.clientWidth);

      const bounds = track.getBoundingClientRect();
      const pills = within(fieldset)
        .getAllByRole("checkbox")
        .map((box) => (box.closest("label") as HTMLElement).getBoundingClientRect());
      for (const pill of pills) {
        expect(pill.left).toBeGreaterThanOrEqual(bounds.left - 0.5);
        expect(pill.right).toBeLessThanOrEqual(bounds.right + 0.5);
      }

      const rows = new Map<number, number>();
      for (const pill of pills)
        rows.set(Math.round(pill.top), (rows.get(Math.round(pill.top)) ?? 0) + 1);
      expect(rows.size).toBeGreaterThan(1);
      expect(Math.max(...rows.values())).toBeGreaterThan(1);
    });
  }

  it("still scrolls sideways on a phone, where the sheet is the screen's width", async () => {
    await page.viewport(...NARROW);
    const { fieldset } = openAttending();
    await settle();
    const group = within(fieldset).getByRole("group", { name: /dietary requirements/i });
    const track = group.firstElementChild as HTMLElement;
    expect(track.scrollWidth).toBeGreaterThan(track.clientWidth);
    const pills = within(fieldset)
      .getAllByRole("checkbox")
      .map((box) => Math.round((box.closest("label") as HTMLElement).getBoundingClientRect().top));
    expect(new Set(pills).size).toBe(1);
  });

  for (const [width, shape] of [
    [767, "bottom sheet, sideways track"],
    [768, "centred panel, wrapped pills"],
  ] as const) {
    it(`is a ${shape} at ${width}px`, async () => {
      await page.viewport(width, 900);
      const { fieldset } = openAttending();
      await settle();
      const sheet = document.querySelector("dialog")!.getBoundingClientRect();
      const group = within(fieldset).getByRole("group", { name: /dietary requirements/i });
      const track = group.firstElementChild as HTMLElement;
      const rows = new Set(
        within(fieldset)
          .getAllByRole("checkbox")
          .map((box) =>
            Math.round((box.closest("label") as HTMLElement).getBoundingClientRect().top),
          ),
      ).size;

      expect({
        onTheFloor: Math.abs(sheet.bottom - window.innerHeight) < 1,
        scrolls: track.scrollWidth > track.clientWidth,
        rows: rows > 1 ? "several" : "one",
      }).toEqual(
        width < 768
          ? { onTheFloor: true, scrolls: true, rows: "one" }
          : { onTheFloor: false, scrolls: false, rows: "several" },
      );
    });
  }
});

describe("ticking a pill after scrolling the track", () => {
  for (const [name, size] of [["phone", NARROW]] as const) {
    it(`leaves the sheet where it was, on ${name}`, async () => {
      await page.viewport(...size);
      const { fieldset } = openAttending();
      await settle();
      await scrollTrackToEnd(fieldset);

      const dialog = document.querySelector("dialog") as HTMLElement;
      const boxes = within(fieldset).getAllByRole("checkbox") as HTMLInputElement[];
      const last = boxes[boxes.length - 1] as HTMLInputElement;
      (last.closest("label") as HTMLElement).click();
      await new Promise(requestAnimationFrame);

      expect(last.checked).toBe(true);

      expect(last.offsetParent).toBe(last.closest("label"));

      expect(dialog.scrollLeft).toBe(0);
      expect((document.querySelector("dialog [tabindex='0']") as HTMLElement).scrollLeft).toBe(0);
    });
  }
});

describe("a stored key this build does not know", () => {
  async function untickStoredKey(size: readonly [number, number], scrolls: boolean) {
    await page.viewport(...size);
    render(() => (
      <EventSheet
        panel="rsvp"
        siteUrl="https://invite.test/w"
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan", "a_future_key"],
            dietaryConsentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    const fieldset = screen.getByRole("group", { name: /priya sharma/i }) as HTMLElement;
    await settle();
    const track = scrolls
      ? await scrollTrackToEnd(fieldset)
      : (within(fieldset).getByRole("group", { name: /dietary requirements/i })
          .firstElementChild as HTMLElement);

    const box = within(fieldset).getByRole("checkbox", {
      name: "A future key",
    }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    const label = box.closest("label") as HTMLElement;
    const pill = label.getBoundingClientRect();
    const bounds = track.getBoundingClientRect();
    expect(pill.left).toBeGreaterThanOrEqual(bounds.left);
    expect(pill.right).toBeLessThanOrEqual(bounds.right + 0.5);
    expect(box.offsetParent).toBe(label);

    box.focus();
    label.click();
    await new Promise(requestAnimationFrame);

    expect(box.isConnected).toBe(true);
    expect(box.checked).toBe(false);
    expect(document.activeElement).toBe(box);
    expect(
      (within(fieldset).getByRole("checkbox", { name: /vegan/i }) as HTMLInputElement).checked,
    ).toBe(true);
    return track;
  }

  it("is inside the wrapped pills and unticks in place, on desktop", async () => {
    const track = await untickStoredKey(WIDE, false);
    expect(track.scrollWidth).toBeLessThanOrEqual(track.clientWidth);
  });

  it("is reachable at the end of the track and unticks in place, on phone", async () => {
    await untickStoredKey(NARROW, true);
    const dialog = document.querySelector("dialog") as HTMLElement;
    expect(dialog.scrollLeft).toBe(0);
    expect((document.querySelector("dialog [tabindex='0']") as HTMLElement).scrollLeft).toBe(0);
  });
});

describe("the close chip", () => {
  for (const [name, size] of [["phone", NARROW]] as const) {
    it(`stays above a pill scrolled under it, on ${name}`, async () => {
      await page.viewport(...size);
      const { fieldset } = openAttending(household);
      await settle();
      await scrollTrackToEnd(fieldset);

      const chip = screen.getByRole("button", { name: /close/i });
      const pill = (within(fieldset).getAllByRole("checkbox").at(-1) as HTMLElement).closest(
        "label",
      ) as HTMLElement;
      const scrollport = document.querySelector("dialog [tabindex='0']") as HTMLElement;

      scrollport.scrollTop += pill.getBoundingClientRect().top - chip.getBoundingClientRect().top;
      await new Promise(requestAnimationFrame);

      const c = chip.getBoundingClientRect();
      const p = pill.getBoundingClientRect();
      const overlap = {
        left: Math.max(c.left, p.left),
        right: Math.min(c.right, p.right),
        top: Math.max(c.top, p.top),
        bottom: Math.min(c.bottom, p.bottom),
      };
      expect(overlap.right, "the pill and the chip must actually meet").toBeGreaterThan(
        overlap.left,
      );
      expect(overlap.bottom, "the pill and the chip must actually meet").toBeGreaterThan(
        overlap.top,
      );

      const hit = document.elementFromPoint(
        (overlap.left + overlap.right) / 2,
        (overlap.top + overlap.bottom) / 2,
      );
      expect(chip.contains(hit)).toBe(true);
    });
  }
});
