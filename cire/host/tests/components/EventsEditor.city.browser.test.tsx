import { cityFiles } from "@cire/places/cities";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import EventsEditor from "../../src/components/EventsEditor";
import { __resetCityFiles } from "../../src/lib/city-search";
import { __resetEventsCache, type EventRow } from "../../src/lib/events-store";
import { browserTimeZone } from "../../src/lib/timezones";
import { deferred } from "../test-support/deferred";
import { pictureEach } from "../test-support/picture-each";

const FILES = cityFiles(
  [
    "Jaipur\tIN\tRajasthan\tAsia/Kolkata",
    "Jaisalmer\tIN\tRajasthan\tAsia/Kolkata",
    "Udaipur\tIN\tRajasthan\tAsia/Kolkata",
    "Udaipur\tIN\tTripura\tAsia/Kolkata",
    "Melbourne\tAU\tVictoria\tAustralia/Melbourne",
    "Paris\tFR\tÎle-de-France\tEurope/Paris",
  ].join("\n"),
);

const OLDER: EventRow = {
  id: "evt_tea",
  name: "Kitchen Tea",
  slug: "kitchen-tea",
  sortOrder: 0,
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T18:00:00+11:00",
  timezone: "Australia/Sydney",
  venueName: "The Glasshouse",
  address: "124 Sample Avenue, Exampleville NSW 2001",
  description: "",
  runOfShow: [],
  gettingThere: null,
  childrenPolicy: null,
  plusOnePolicy: null,
  guestPolicyNote: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};

const TEA: EventRow = { ...OLDER, place: null };

const REFUSED = "Choose the town from the list, or clear the field.";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

const files = vi.fn<(key: string) => Response | Promise<Response>>();
const drawer = () => screen.findByRole("dialog", { name: "Edit event" });
const city = () => screen.getByRole<HTMLInputElement>("combobox", { name: "City (optional)" });
const done = () => userEvent.click(screen.getByRole("button", { name: "Done" }));
const zone = () => screen.getByLabelText<HTMLSelectElement>("Timezone");
const gone = (dialog: HTMLElement) => waitFor(() => expect(dialog.isConnected).toBe(false));

async function openEditor(event: EventRow) {
  authFetch.mockImplementation(async (url: unknown) =>
    json(String(url).endsWith("/changes/head") ? { revision: "rev_1" } : [event]),
  );
  render(() => <EventsEditor weddingId="wed_1" />);
  await screen.findByRole("button", { name: "Edit" });
}

async function openTea(event: EventRow = TEA) {
  await openEditor(event);
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  return drawer();
}

async function addEvent() {
  await openEditor(TEA);
  await userEvent.click(screen.getByRole("button", { name: "Add event" }));
  return drawer();
}

async function pickCity(typed: string, row: string) {
  await userEvent.fill(city(), typed);
  await screen.findByRole("option", { name: row });
  await userEvent.keyboard("{Enter}");
}

const pickJaipur = () => pickCity("jaipur", "Jaipur, Rajasthan, India");

async function startsIn(month: string) {
  await userEvent.click(screen.getByLabelText("Start date, no date set"));
  while (screen.queryByRole("grid", { name: new RegExp(`^${month}`) }) === null) {
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
  }
  await userEvent.click(screen.getByRole("gridcell", { name: new RegExp(`\\b15 ${month}`) }));
  await userEvent.fill(screen.getByLabelText("Start time"), "16:00");
}

function holdJaipur() {
  const gate = deferred<void>();
  const landed = vi.fn();
  files.mockImplementation(async (key) => {
    await gate.promise;
    const file = json(JSON.parse(FILES.get(key)!));
    const read = file.json.bind(file);
    file.json = async () => {
      const towns = await read();
      setTimeout(landed);
      return towns;
    };
    return file;
  });
  return async () => {
    gate.resolve();
    await waitFor(() => expect(landed).toHaveBeenCalled());
  };
}

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/event-city",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
      city().scrollIntoView({ block: "center" });
    },
  });

const picturesOfDone = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/event-city",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
    },
    before: done,
  });

describe("the city in the event form", () => {
  beforeEach(async () => {
    await page.viewport(1280, 900);
    __resetEventsCache();
    __resetCityFiles();
    files.mockImplementation((key) => json(JSON.parse(FILES.get(key) ?? '{"z":[],"r":[],"c":[]}')));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const key = /^\/cities\/(\w+)\.json$/.exec(String(url))?.[1];
      return key === undefined ? real(url, init) : files(key);
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    authFetch.mockReset();
    files.mockReset();
    delete document.documentElement.dataset.theme;
  });

  it("holds Done over text that means no town, and says what to do", async () => {
    const dialog = await openTea();
    await userEvent.fill(city(), "udaipur");
    await done();
    const alert = await within(dialog).findByText(REFUSED);
    expect(alert.closest("[role=alert]")).toBeTruthy();
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(document.activeElement).toBe(city());
    expect(city().getAttribute("aria-invalid")).toBe("true");
    await picturesOfDone("event-form-refused");

    await userEvent.clear(city());
    expect(within(dialog).queryByText(REFUSED)).toBeNull();
    await done();
    await gone(dialog);
  });

  it("drops such text when the form is closed with Escape", async () => {
    const dialog = await openTea();
    await userEvent.fill(city(), "udaipur");
    await userEvent.click(within(dialog).getByLabelText("Venue name"));
    await userEvent.keyboard("{Escape}");
    await gone(dialog);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const again = await drawer();
    expect(city().value).toBe("");
    await done();
    await gone(again);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("leaves the field out for an API whose events read carries no place", async () => {
    const dialog = await openTea(OLDER);
    expect(within(dialog).getByLabelText("Address")).toBeTruthy();
    expect(within(dialog).queryByRole("combobox", { name: /^City/ })).toBeNull();
  });

  it("offers its towns over the form, in both themes", async () => {
    await openTea();
    await userEvent.fill(city(), "jai");
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(2));
    await pictures("event-form-list-open");
  });

  it("says when a town moved a new event's clock, in both themes", async () => {
    await openEditor(TEA);
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    const dialog = await drawer();
    await userEvent.fill(city(), "jaipur");
    await screen.findByRole("option", { name: "Jaipur, Rajasthan, India" });
    await userEvent.keyboard("{Enter}");
    const line = await within(dialog).findByText(
      "This event is now in India time (GMT+5:30), set under Timezone.",
    );
    expect(line.closest("[aria-live=polite]")).toBeTruthy();
    expect(city().getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Timezone").value).toBe("Asia/Kolkata");
    await pictures("event-form-chosen");
  });

  it("puts a city back on Escape with the clock it gave the event", async () => {
    const dialog = await addEvent();
    await startsIn("July");
    await pickJaipur();
    await done();
    await gone(dialog);
    const row = await screen.findByText(/4:00.pm.* · Asia\/Kolkata$/);
    const when = row.textContent;
    await userEvent.click(screen.getAllByRole("button", { name: "Edit" }).at(-1)!);
    const again = await drawer();
    await userEvent.clear(city());
    await waitFor(() => expect(zone().value).toBe(browserTimeZone()));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(city().value).toBe("Jaipur, India"));
    expect(zone().value).toBe("Asia/Kolkata");
    await done();
    await gone(again);
    expect(screen.getByText(/ · Asia\/Kolkata$/).textContent).toBe(when);
  });

  it("puts a city back on Escape and leaves the zone picked by hand", async () => {
    await addEvent();
    await pickJaipur();
    await userEvent.selectOptions(zone(), "Asia/Dubai");
    await userEvent.clear(city());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(city().value).toBe("Jaipur, India"));
    expect(zone().value).toBe("Asia/Dubai");
  });

  it("keeps a zone picked by hand when a town left earlier is settled", async () => {
    const land = holdJaipur();
    const dialog = await addEvent();
    await userEvent.fill(city(), "jaipur");
    await userEvent.click(within(dialog).getByLabelText("Address"));
    await userEvent.selectOptions(zone(), "Asia/Dubai");
    await land();
    await waitFor(() => expect(city().value).toBe("Jaipur, India"));
    expect(zone().value).toBe("Asia/Dubai");
  });

  it("says no more of a town's clock once another zone is picked by hand", async () => {
    const dialog = await addEvent();
    await pickJaipur();
    await within(dialog).findByText(/^This event is now in India time/);
    await userEvent.selectOptions(zone(), "Asia/Tokyo");
    await waitFor(() => expect(within(dialog).queryByText(/^This event is now in/)).toBeNull());
  });

  it("says nothing when the event was on the town's clock under its other name", async () => {
    const dialog = await addEvent();
    await userEvent.selectOptions(zone(), "Asia/Calcutta");
    await pickJaipur();
    expect(city().value).toBe("Jaipur, India");
    expect(within(dialog).queryByText(/^This event/)).toBeNull();
  });

  it("takes no town that lands while the form is closing", async () => {
    const land = holdJaipur();
    const dialog = await addEvent();
    await userEvent.fill(city(), "jaipur");
    await userEvent.click(within(dialog).getByLabelText("Address"));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.hasAttribute("data-closing")).toBe(true));
    const leaving = document.getAnimations().filter((one) => one.playState === "running");
    for (const one of leaving) one.pause();
    await land();
    expect(dialog.isConnected).toBe(true);
    for (const one of leaving) one.finish();
    await gone(dialog);
    await userEvent.click(screen.getAllByRole("button", { name: "Edit" }).at(-1)!);
    await drawer();
    expect(city().value).toBe("");
    expect(zone().value).toBe(browserTimeZone());
  });

  it("says a saved event's clock stays, while the city keeps another", async () => {
    const dialog = await openTea();
    await pickJaipur();
    const line = await within(dialog).findByText(
      "This event stays in Sydney time (GMT+11). Change it under Timezone.",
    );
    expect(line.closest("[aria-live=polite]")).toBeTruthy();
    expect(city().getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    expect(zone().value).toBe("Australia/Sydney");
    await pictures("event-form-zone-stays");
    await pickCity("melbourne", "Melbourne, Victoria, Australia");
    await waitFor(() => expect(within(dialog).queryByText(/stays in/)).toBeNull());
    expect(city().value).toBe("Melbourne, Australia");
    expect(zone().value).toBe("Australia/Sydney");
  });

  it("says its list did not load, in both themes", async () => {
    files.mockImplementation(() => new Response("Busy", { status: 503 }));
    const dialog = await openTea();
    await userEvent.fill(city(), "jaipur");
    expect(await within(dialog).findByRole("button", { name: "Try again" })).toBeTruthy();
    await pictures("event-form-not-loaded");

    const asks = files.mock.calls.length;
    await userEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(files.mock.calls.length).toBeGreaterThan(asks));
    await within(dialog).findByRole("button", { name: "Try again" });
    await pictures("event-form-not-loaded-again");

    await done();
    expect(await within(dialog).findByText("Try again, or clear the field.")).toBeTruthy();
    await picturesOfDone("event-form-refused-not-loaded");
  });

  it("says Paris time in words for a new event in July, in both themes", async () => {
    const dialog = await addEvent();
    await startsIn("July");
    await pickCity("paris", "Paris, Île-de-France, France");
    const line = "This event is now in France time (GMT+2), set under Timezone.";
    expect(await within(dialog).findByText(line)).toBeTruthy();
    await pictures("event-form-paris-july");
  });
});
