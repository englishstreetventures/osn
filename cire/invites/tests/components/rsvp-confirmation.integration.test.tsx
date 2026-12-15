import { toast } from "@shared/toast";
import { render, cleanup, fireEvent, within } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { describe, it, expect, vi, afterEach } from "vitest";

import { EventCard } from "../../src/components/EventCard";
import { EventSheet } from "../../src/components/EventSheet";
import { hasHouseholdResponded, TOTAL_DURATION_MS } from "../../src/components/rsvp-responded";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";

vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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

const raj: FamilyMember = {
  guestId: "guest-raj",
  firstName: "Raj",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

const savedRow: RsvpSummary = {
  guestId: "guest-priya",
  eventId: "event-1",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: false,
};

function respondButton(): HTMLButtonElement {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

function fillIsUp(): boolean {
  const fill = respondButton().querySelector("span[aria-hidden='true']");
  return (fill?.className ?? "").includes("scale-x-100");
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

function Harness(props: { members?: FamilyMember[]; startingRsvps?: RsvpSummary[] } = {}) {
  const members = props.members ?? [priya];
  const [open, setOpen] = createSignal(false);
  const [justResponded, setJustResponded] = createSignal(false);
  const [rsvps, setRsvps] = createSignal<RsvpSummary[]>(props.startingRsvps ?? []);

  return (
    <>
      <EventCard
        event={event}
        responded={hasHouseholdResponded(event, members, rsvps())}
        justResponded={justResponded()}
        covered={open()}
        onCelebrated={() => setJustResponded(false)}
        onRespond={() => setOpen(true)}
        onDetails={() => {}}
      />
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
    </>
  );
}

async function submit() {
  fireEvent.click(respondButton());
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
  fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
  await vi.advanceTimersByTimeAsync(0);
}

describe("RSVP confirmation — RsvpPanel ↔ EventCard", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.mocked(toast.success).mockClear();
  });

  function stubOkFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ rsvps: [savedRow] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
  }

  it("never sweeps the fill while the sheet is still over the button", async () => {
    stubOkFetch();
    vi.useFakeTimers();
    render(() => <Harness />);
    await submit();

    expect(sheet()).toBeTruthy();
    expect(document.querySelector("button[type='submit']")!.textContent).toContain("Saved");
    expect(fillIsUp()).toBe(false);
  });

  it("turns the fill on in the same pass the sheet leaves the DOM", async () => {
    stubOkFetch();
    vi.useFakeTimers();
    render(() => <Harness />);
    await submit();

    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(sheet()).toBeNull();
    expect(fillIsUp()).toBe(true);

    const path = respondButton().querySelector("svg path") as SVGPathElement;
    expect(path.getAttribute("class")).toContain("animate-tick-draw");
  });

  it("settles to a permanent fill and tick once the celebration ends", async () => {
    stubOkFetch();
    vi.useFakeTimers();
    render(() => <Harness />);
    await submit();
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS);

    expect(fillIsUp()).toBe(true);
    const path = respondButton().querySelector("svg path") as SVGPathElement;
    expect(path).toBeTruthy();
    expect(path.hasAttribute("stroke-dasharray")).toBe(false);
  });

  it("still marks the button when the guest dismisses mid-dwell, just without the draw", async () => {
    stubOkFetch();
    vi.useFakeTimers();
    render(() => <Harness />);
    await submit();

    fireEvent.keyDown(document, { key: "Escape" });
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS + TOTAL_DURATION_MS);

    expect(sheet()).toBeNull();
    expect(fillIsUp()).toBe(true);
    const svg = respondButton().querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute("class")).toContain("text-bg");
    const path = svg!.querySelector("path") as SVGPathElement;
    expect(path.hasAttribute("stroke-dasharray")).toBe(false);
  });

  it("plays nothing on an edit to an already-complete reply, and keeps the mark", async () => {
    stubOkFetch();
    vi.useFakeTimers();
    render(() => <Harness startingRsvps={[savedRow]} />);

    expect(fillIsUp()).toBe(true);

    await submit();

    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(sheet()).toBeNull();
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    expect(fillIsUp()).toBe(true);
    const path = respondButton().querySelector("svg path") as SVGPathElement;
    expect(path.hasAttribute("stroke-dasharray")).toBe(false);
    expect(path.getAttribute("class") ?? "").not.toContain("animate-tick-draw");

    await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS);
    expect(fillIsUp()).toBe(true);
    expect(respondButton().querySelector("svg")).toBeTruthy();
  });

  it("only sweeps the fill once every invited member has answered — a partial save gets the toast, not the celebration", async () => {
    vi.useFakeTimers();
    const rajRow = {
      guestId: "guest-raj",
      eventId: "event-1",
      status: "declined",
      dietary: "",
      dietaryPresets: [],
      consentCurrent: false,
    };
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        call += 1;
        const rajNow = call === 2 ? rajRow : { ...rajRow, status: "attending" };
        const rows = call === 1 ? [savedRow] : [savedRow, rajNow];
        return Promise.resolve(
          new Response(JSON.stringify({ rsvps: rows }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );
    render(() => <Harness members={[priya, raj]} />);

    fireEvent.click(respondButton());
    await vi.advanceTimersByTimeAsync(0);
    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(sheet()).toBeNull();
    expect(fillIsUp()).toBe(false);
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);

    fireEvent.click(respondButton());
    await vi.advanceTimersByTimeAsync(0);
    fireEvent.click(within(fieldsetFor("Raj")).getByText("Not attending"));
    fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(fillIsUp()).toBe(true);
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(2);
    expect(
      (respondButton().querySelector("svg path") as SVGPathElement).getAttribute("class"),
    ).toContain("animate-tick-draw");

    await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS);

    fireEvent.click(respondButton());
    await vi.advanceTimersByTimeAsync(0);
    fireEvent.click(within(fieldsetFor("Raj")).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(3);
    expect(fillIsUp()).toBe(true);
    const path = respondButton().querySelector("svg path") as SVGPathElement;
    expect(path.hasAttribute("stroke-dasharray")).toBe(false);
    expect(path.getAttribute("class") ?? "").not.toContain("animate-tick-draw");
  });
});
