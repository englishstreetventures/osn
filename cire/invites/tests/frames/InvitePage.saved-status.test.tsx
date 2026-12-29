import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { mockViewport } from "../../../ui/tests/test-support/viewport";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import AtelierInvitePage from "../../src/frames/atelier/InvitePage";
import ClassicInvitePage from "../../src/frames/classic/InvitePage";
import GalaInvitePage from "../../src/frames/gala/InvitePage";
import { withSession } from "../test-support/claim-fetch";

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

const replyTo = (eventId: string) => ({ ...reply, eventId });

const event = (id: string, name: string, sortOrder: number) => ({
  id,
  name,
  description: "",
  startAt: "2027-09-18T16:00:00+10:00",
  endAt: "2027-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder,
  imageUrl: null,
});

const person = (guestId: string, firstName: string, eventIds: string[]) => ({
  guestId,
  firstName,
  lastName: "Sharma",
  nickname: null,
  eventIds,
});

const claim = {
  publicId: "SHARMA-JOY-RK97",
  familyName: "Sharma",
  members: [person("priya", "Priya", ["mehndi", "sangeet"])],
  events: [event("mehndi", "Mehndi", 0), event("sangeet", "Sangeet", 1)],
};

const nextHousehold = {
  publicId: "LEE-ELM-CD34",
  familyName: "Lee",
  members: [person("jo", "Jo", ["dinner"])],
  events: [event("dinner", "Dinner", 0)],
  rsvps: [],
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
      if (now === before || !now.includes("RSVP for")) continue;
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
  let held: Promise<unknown> = Promise.resolve();
  let ear: ReturnType<typeof listen>;

  beforeEach(() => {
    restoreViewport = mockViewport(false);
    document.cookie = "cire_claimed=1; Path=/";
    refuseSaves = false;
    onFile = [];
    held = Promise.resolve();
    const session = {
      ...claim,
      get rsvps() {
        return onFile;
      },
    };
    const inner = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/api/claim")) return json(200, nextHousehold);
      if (!url.endsWith("/api/rsvp")) return json(404, {});
      const { rsvps } = JSON.parse(String(init?.body)) as { rsvps: { eventId: string }[] };
      await held;
      if (refuseSaves) return json(429, { error: "rate_limited" });
      const sent = rsvps.map(({ eventId }) => replyTo(eventId));
      onFile = [...onFile.filter((row) => sent.every((s) => s.eventId !== row.eventId)), ...sent];
      return json(200, { rsvps: onFile });
    };
    const answer = withSession(session, inner as typeof fetch);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input).includes("/session")) await held;
      return answer(input, init);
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

  const respond = (card = 0) =>
    within(document.querySelectorAll<HTMLElement>("[data-event-card]")[card]!).getByRole("button", {
      name: /^(Respond|RSVP given)/,
    });
  const submit = () => document.querySelector("dialog button[type='submit']") as HTMLButtonElement;
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  async function open(card = 0) {
    fireEvent.click(respond(card));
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

  const toasts = () =>
    [...document.querySelectorAll("[data-toast-id]")].map((el) => ({
      text: el.textContent,
      live: el.getAttribute("aria-live"),
    }));
  const inRegion = () => liveRegions().map((el) => el.textContent);
  const signOut = () => fireEvent.click(screen.getByRole("button", { name: /Sign out$/ }));

  function holdSaves() {
    let release!: () => void;
    held = new Promise<void>((resolve) => (release = resolve));
    return async () => {
      release();
      await later(0);
    };
  }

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
    signOut();
    await later(SETTLED_MS);

    expect(document.querySelector("[data-event-card]")).toBeNull();
    expect(region.textContent).toBe("");
  });

  it("leaves the region exposed and empty for a moment before the words go in", async () => {
    await openPage();
    await save();
    await close();
    expect(inRegion()).not.toContain(SAVED);
    await later(100);
    expect(inRegion()).not.toContain(SAVED);
    await later(100);
    expect(inRegion()).toContain(SAVED);
  });

  it("gives the next household no word of a save made just before the sign-out", async () => {
    await openPage();
    await save();
    await close();
    signOut();
    fireEvent.input(screen.getByPlaceholderText(/PATEL-JOY/), {
      target: { value: nextHousehold.publicId },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open invitation" }));
    await later(10_000);

    expect(document.body.textContent).toContain("Dinner");
    expect(document.body.textContent).not.toContain("Mehndi");
    expect(ear.heard).toEqual([]);
  });

  it.each([
    ["a new reply", () => []],
    ["the reply on file", () => [reply]],
  ])("shows and says %s, once, when the save lands on a closed sheet", async (_, before) => {
    onFile = before();
    await openPage();
    const land = holdSaves();
    await save();
    expect(submit().textContent).toBe("Saving…");
    await close();
    await later(SETTLED_MS);
    expect(toasts()).toEqual([]);
    expect(ear.heard).toEqual([]);

    await land();
    expect(toasts()).toEqual([{ text: `Success: ${SAVED}`, live: "off" }]);
    await later(10_000);
    expect(ear.heard.map((h) => [h.words, h.stoodBefore, h.sheetUp])).toEqual([
      [SAVED, true, false],
    ]);
  });

  it("holds a late save's words until another event's sheet has closed", async () => {
    await openPage();
    const land = holdSaves();
    await save();
    await close();
    await open(1);
    await land();
    expect(toasts()).toEqual([{ text: `Success: ${SAVED}`, live: "off" }]);
    await later(SETTLED_MS);
    expect(ear.heard).toEqual([]);

    await close();
    await later(SETTLED_MS);
    expect(ear.heard.map((h) => [h.words, h.sheetUp])).toEqual([[SAVED, false]]);
  });

  it("names both events when a late save and the open sheet's land before it closes", async () => {
    await openPage();
    const land = holdSaves();
    await save();
    await close();
    await open(1);
    await save();
    await land();
    await later(SETTLED_MS);

    expect(ear.heard.map((h) => h.words)).toEqual([
      `${SAVED} Your RSVP for Sangeet has been saved.`,
    ]);
  });

  it("names an event once when two of its saves land before the sheet closes", async () => {
    await openPage();
    const land = holdSaves();
    await save();
    await close();
    await open();
    await save();
    await land();
    await later(SETTLED_MS);

    expect(ear.heard.map((h) => h.words)).toEqual([SAVED]);
  });

  it("says each of two late saves of one event", async () => {
    await openPage();
    const landFirst = holdSaves();
    await save();
    await close();
    await open();
    await save();
    await close();
    const landSecond = holdSaves();
    await landFirst();
    await later(SETTLED_MS);
    expect(ear.heard.map((h) => h.words)).toEqual([SAVED]);

    await landSecond();
    await later(SETTLED_MS);
    expect(ear.heard.map((h) => h.words)).toEqual([SAVED, SAVED]);
  });

  it("shows and announces the refusal of a save whose sheet has closed", async () => {
    refuseSaves = true;
    await openPage();
    const land = holdSaves();
    await save();
    await close();
    await land();

    expect(toasts()).toEqual([
      { text: "Error: Too many requests. Please try again in a moment.", live: "assertive" },
    ]);
    await later(SETTLED_MS);
    expect(ear.heard).toEqual([]);
  });

  it.each([
    ["a save", false, () => []],
    ["a refused save", true, () => []],
    ["a save of the reply on file", false, () => [reply]],
  ])("shows and says nothing of %s that ends after sign-out", async (_, refused, before) => {
    refuseSaves = refused;
    onFile = before();
    await openPage();
    const land = holdSaves();
    await save();
    await close();
    signOut();
    await land();
    expect(toasts()).toEqual([]);
    await later(SETTLED_MS);

    expect(ear.heard).toEqual([]);
    expect(document.body.textContent).not.toContain("Mehndi");
  });
});
