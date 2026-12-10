import { cleanup, render } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";
import { EventCard } from "../../src/components/EventCard";
import { EventSheet } from "../../src/components/EventSheet";
import {
  hasHouseholdResponded,
  SWEEP_DURATION_MS,
  TOTAL_DURATION_MS,
} from "../../src/components/rsvp-responded";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";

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

const row = (guestId: string): RsvpSummary => ({
  guestId,
  eventId: "event-1",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  dietaryConsentCurrent: false,
});

function Harness(props: { members?: FamilyMember[] }) {
  const members = props.members ?? [priya];
  const [open, setOpen] = createSignal(false);
  const [justResponded, setJustResponded] = createSignal(false);
  const [rsvps, setRsvps] = createSignal<RsvpSummary[]>([]);

  return (
    <section style={{ "background-color": "var(--invite-section-bg, transparent)" }}>
      <div data-event-card style={{ transform: "translateY(0px)", opacity: "1" }}>
        <EventCard
          event={event}
          responded={hasHouseholdResponded(event, members, rsvps())}
          justResponded={justResponded()}
          covered={open()}
          onCelebrated={() => setJustResponded(false)}
          onRespond={() => setOpen(true)}
          onDetails={() => {}}
        />
      </div>
      <Show when={open()}>
        <EventSheet
          panel="rsvp"
          siteUrl="https://invite.test/w"
          event={event}
          members={members}
          existingRsvps={rsvps()}
          apiUrl="https://api.test"
          onClose={() => setOpen(false)}
          onSubmitted={(updated: RsvpSummary[]) => setRsvps(updated)}
          onConfirmed={() => setJustResponded(true)}
        />
      </Show>
    </section>
  );
}

function respondButton(): HTMLButtonElement {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

function fill(): HTMLElement {
  return respondButton().querySelector("span[aria-hidden='true']") as HTMLElement;
}

function scaleX(el: HTMLElement): number {
  const raw = getComputedStyle(el).scale;
  if (raw === "none") return 1;
  return Number.parseFloat(raw.split(" ")[0]!);
}

function sheet(): HTMLElement | null {
  return document.querySelector("dialog");
}

function fieldsetFor(name: string): HTMLElement {
  for (const l of document.querySelectorAll("legend")) {
    if ((l.textContent ?? "").includes(name)) return l.closest("fieldset") as HTMLElement;
  }
  throw new Error(`fieldset for ${name} not found`);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SETTLED = { timeout: SAVED_DWELL_MS + SWEEP_DURATION_MS + 3000, interval: 50 };

function answer(name: string) {
  const buttons = [...fieldsetFor(name).querySelectorAll("button")];
  (buttons.find((b) => b.textContent === "Attending") as HTMLButtonElement).click();
  flush();
}

function save() {
  (document.querySelector("button[type='submit']") as HTMLButtonElement).click();
  flush();
}

function okFetchReturning(...rows: RsvpSummary[]) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ rsvps: rows }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("RSVP confirmation, end to end and painted", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("leaves the fill painted for the long haul after a complete save", async () => {
    vi.stubGlobal("fetch", okFetchReturning(row("guest-priya")));
    render(() => <Harness />);

    respondButton().click();
    await wait(0);
    answer("Priya");
    save();

    await vi.waitFor(() => {
      expect(document.querySelector("button[type='submit']")!.textContent).toContain("Saved");
      expect(sheet()).toBeTruthy();
      expect(scaleX(fill())).toBe(0);
    });

    await vi.waitFor(() => {
      expect(sheet()).toBeNull();
      expect(scaleX(fill())).toBe(1);
    }, SETTLED);

    await wait(TOTAL_DURATION_MS + 2000);
    expect(scaleX(fill())).toBe(1);
    expect(respondButton().querySelector("svg")).not.toBeNull();
  });
});
