import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { mockViewport } from "../../../ui/tests/test-support/viewport";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import AtelierInvitePage from "../../src/frames/atelier/InvitePage";
import ClassicInvitePage from "../../src/frames/classic/InvitePage";
import GalaInvitePage from "../../src/frames/gala/InvitePage";

const SAVED = "Your RSVP for Mehndi has been saved.";
const SETTLED_MS = SAVED_DWELL_MS + 2000;

const reply = {
  guestId: "priya",
  eventId: "mehndi",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
};

const claim = {
  publicId: "SHARMA-JOY-RK97",
  familyName: "Sharma",
  members: [
    {
      guestId: "priya",
      firstName: "Priya",
      lastName: "Sharma",
      nickname: null,
      eventIds: ["mehndi"],
    },
  ],
  events: [
    {
      id: "mehndi",
      name: "Mehndi",
      description: "",
      startAt: "2027-09-18T16:00:00+10:00",
      endAt: "2027-09-18T22:00:00+10:00",
      timezone: "Australia/Sydney",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
    },
  ],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const dialog = () => document.querySelector("dialog");

const liveRegions = () =>
  [
    ...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"], [aria-live]'),
  ].filter((el) => el.getAttribute("aria-live") !== "off");

interface Heard {
  words: string;
  region: HTMLElement;
  stoodBefore: boolean;
  sheetUp: boolean;
}

function listen() {
  const heard: Heard[] = [];
  const words = new Map(liveRegions().map((el) => [el, el.textContent ?? ""]));
  const observer = new MutationObserver(() => {
    for (const region of liveRegions()) {
      const before = words.get(region);
      const now = region.textContent ?? "";
      words.set(region, now);
      if (now === before || !now.includes("RSVP for Mehndi")) continue;
      heard.push({
        words: now,
        region,
        stoodBefore: before !== undefined,
        sheetUp: dialog() !== null,
      });
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return { heard, stop: () => observer.disconnect() };
}

beforeAll(async () => {
  await Promise.all([
    import("../../src/components/EventSheet"),
    import("../../src/components/EventCard"),
  ]);
}, 30_000);

describe.each([
  ["classic", ClassicInvitePage],
  ["gala", GalaInvitePage],
  ["atelier", AtelierInvitePage],
] as const)("what the %s invite says aloud of a saved RSVP", (_frame, InvitePage) => {
  let restoreViewport = () => {};
  let refuseSaves = false;
  let onFile: (typeof reply)[] = [];
  let ear: ReturnType<typeof listen>;

  beforeEach(() => {
    restoreViewport = mockViewport(false);
    document.cookie = "cire_claimed=1; Path=/";
    refuseSaves = false;
    onFile = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/api/claim/session")) {
        return Promise.resolve(json(200, { ...claim, rsvps: onFile }));
      }
      if (!url.endsWith("/api/rsvp")) return Promise.resolve(json(404, {}));
      if (refuseSaves) return Promise.resolve(json(429, { error: "rate_limited" }));
      onFile = [reply];
      return Promise.resolve(json(200, { rsvps: onFile }));
    });
  });

  afterEach(() => {
    ear.stop();
    cleanup();
    vi.useRealTimers();
    resetToasts();
    restoreViewport();
    vi.unstubAllGlobals();
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  });

  const respond = () =>
    within(document.querySelector("[data-event-card]") as HTMLElement).getByRole("button", {
      name: /^(Respond|RSVP given)/,
    });
  const submit = () => document.querySelector("dialog button[type='submit']") as HTMLButtonElement;
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  async function open() {
    fireEvent.click(respond());
    await later(0);
    expect(submit()).toBeTruthy();
  }

  async function save() {
    fireEvent.click(screen.getByRole("button", { name: "Attending", hidden: true }));
    fireEvent.click(submit());
    await later(0);
  }

  async function openPage() {
    render(() => <InvitePage apiUrl="https://api.test" siteUrl="https://i.test" slug="sharma" />);
    await screen.findByText("Mehndi");
    await waitFor(() => expect(respond()).toBeTruthy());
    ear = listen();
    vi.useFakeTimers();
    await open();
  }

  const close = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
    for (let i = 0; i < 100 && dialog(); i++) await later(1);
    expect(dialog()).toBeNull();
  };

  it("says it once, after the sheet has gone, from a region that stood before the save", async () => {
    await openPage();
    await save();
    expect(submit().textContent).toBe("Saved");
    await later(SETTLED_MS);

    expect(dialog()).toBeNull();
    expect(ear.heard).toEqual([
      { words: SAVED, region: expect.any(HTMLElement), stoodBefore: true, sheetUp: false },
    ]);
  });

  it("keeps the words in the document long after the sheet has gone", async () => {
    await openPage();
    await save();
    await later(SETTLED_MS);
    const [{ region }] = ear.heard as [Heard];
    await later(10_000);

    expect(region.isConnected).toBe(true);
    expect(region.textContent).toBe(SAVED);
  });

  it("says it again for a second save of the same reply", async () => {
    await openPage();
    await save();
    await later(SETTLED_MS);
    await open();
    await save();
    await later(SETTLED_MS);

    expect(ear.heard.map((h) => [h.words, h.sheetUp])).toEqual([
      [SAVED, false],
      [SAVED, false],
    ]);
    expect(ear.heard[1]!.region).toBe(ear.heard[0]!.region);
  });

  it("says it when the guest closes the sheet as it reads Saved", async () => {
    await openPage();
    await save();
    expect(submit().textContent).toBe("Saved");
    await close();
    await later(SETTLED_MS);

    expect(ear.heard.map((h) => [h.words, h.sheetUp])).toEqual([[SAVED, false]]);
  });

  it("says nothing for a refused save", async () => {
    refuseSaves = true;
    await openPage();
    await save();
    expect(document.querySelector("dialog [role='alert']")).toBeTruthy();
    await later(SETTLED_MS);
    await close();
    await later(SETTLED_MS);

    expect(ear.heard).toEqual([]);
  });

  it("says nothing more when the sheet is opened and closed with nothing saved", async () => {
    await openPage();
    await save();
    await later(SETTLED_MS);
    await open();
    await later(SETTLED_MS);
    await close();
    await later(SETTLED_MS);

    expect(ear.heard).toHaveLength(1);
  });

  it("waits for a sheet opened again before the words are said", async () => {
    await openPage();
    await save();
    await close();
    await open();
    await later(SETTLED_MS);
    expect(ear.heard).toEqual([]);

    await close();
    await later(SETTLED_MS);
    expect(ear.heard.map((h) => [h.words, h.sheetUp])).toEqual([[SAVED, false]]);
  });

  it("holds no event's name once the household has signed out", async () => {
    await openPage();
    await save();
    await later(SETTLED_MS);
    const [{ region }] = ear.heard as [Heard];
    fireEvent.click(screen.getByRole("button", { name: /Sign out$/ }));
    await later(SETTLED_MS);

    expect(document.querySelector("[data-event-card]")).toBeNull();
    expect(region.textContent).toBe("");
  });
});
