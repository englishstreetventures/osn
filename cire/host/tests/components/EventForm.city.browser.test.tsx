import { cityFiles } from "@cire/places/cities";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

import { __resetCityFiles } from "../../src/lib/city-search";
import type { EventRow } from "../../src/lib/events-store";
import { browserTimeZone } from "../../src/lib/timezones";
import { deferred } from "../test-support/deferred";
import {
  cardButton,
  eventForm,
  formGone,
  openEventsAt,
  resetEventPage,
  resizeEvents,
} from "../test-support/event-page";
import { createEventServer, eventRow, json } from "../test-support/event-server";
import { pictureEach, settle } from "../test-support/picture-each";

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

const OLDER = eventRow({
  id: "evt_tea",
  name: "Kitchen Tea",
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T18:00:00+11:00",
  venueName: "The Glasshouse",
  address: "124 Sample Avenue, Exampleville NSW 2001",
});

const TEA: EventRow = { ...OLDER, place: null };
const JAIPUR = { city: "Jaipur", country: "IN" };

const REFUSED = "Choose the town from the list, or clear the field.";

let server: ReturnType<typeof createEventServer>;

const files = vi.fn<(key: string) => Response | Promise<Response>>();
const city = () => screen.getByRole<HTMLInputElement>("combobox", { name: "City (optional)" });
const zone = () => screen.getByLabelText<HTMLSelectElement>("Time zone");
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const save = () => press("Save");
const sent = () => server.previews().at(-1)?.desiredState.events;

async function openPage(...rows: EventRow[]) {
  server = createEventServer(rows);
  await openEventsAt(server, 1280, 900);
}

async function openForm(name: string) {
  await userEvent.click(cardButton(name));
  return eventForm();
}

async function openTea(event: EventRow = TEA) {
  await openPage(event);
  return openForm("Kitchen Tea");
}

async function addEvent() {
  await openPage(TEA);
  await press("Add event");
  return eventForm();
}

async function pickCity(typed: string, row: string) {
  await userEvent.fill(city(), typed);
  await screen.findByRole("option", { name: row });
  await userEvent.keyboard("{Enter}");
}

const pickJaipur = () => pickCity("jaipur", "Jaipur, Rajasthan, India");

async function startsIn(month: string) {
  await userEvent.click(screen.getByLabelText("Date, no date set"));
  while (screen.queryByRole("grid", { name: new RegExp(`^${month}`) }) === null) {
    await press("Next month");
  }
  await userEvent.click(screen.getByRole("gridcell", { name: new RegExp(`\\b15 ${month}`) }));
  await userEvent.fill(screen.getByLabelText("Starts"), "16:00");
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

const pictures = (name: string, before = async () => {}) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/event-city",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
    },
    before: async () => {
      await resizeEvents(window.innerWidth, window.innerHeight);
      await before();
      city().scrollIntoView({ block: "center" });
    },
  });

describe("the city in the event form", () => {
  beforeEach(() => {
    __resetCityFiles();
    files.mockImplementation((key) => json(JSON.parse(FILES.get(key) ?? '{"z":[],"r":[],"c":[]}')));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const key = /^\/cities\/(\w+)\.json$/.exec(String(url))?.[1];
      return key === undefined ? real(url, init) : files(key);
    });
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    resetEventPage();
    files.mockReset();
    delete document.documentElement.dataset.theme;
  });

  it("holds Save over text that means no town, sends nothing, and says what to do", async () => {
    const form = await openTea();
    await userEvent.fill(screen.getByLabelText("Address"), "12 Chapel Street");
    await userEvent.fill(city(), "udaipur");
    await save();
    const alert = await within(form).findByText(REFUSED);
    expect(alert.closest("[role=alert]")).toBeTruthy();
    expect(form.isConnected).toBe(true);
    expect(server.previews()).toEqual([]);
    expect(document.activeElement).toBe(city());
    expect(city().getAttribute("aria-invalid")).toBe("true");
    await pictures("event-form-refused", save);

    await userEvent.clear(city());
    expect(within(form).queryByText(REFUSED)).toBeNull();
    await save();
    await formGone();
    expect(sent()).toMatchObject([{ address: "12 Chapel Street", place: null }]);
  });

  it("goes to the first thing wrong when the name is missing too", async () => {
    const form = await openTea();
    const name = screen.getByLabelText<HTMLInputElement>("Name");
    await userEvent.clear(name);
    await userEvent.fill(city(), "udaipur");
    await save();
    await within(form).findByText(REFUSED);
    expect(within(form).getByText("Event name is required.")).toBeTruthy();
    expect(document.activeElement).toBe(name);
    expect(server.previews()).toEqual([]);
  });

  it("drops such text when the form is closed with Cancel", async () => {
    await openTea();
    await userEvent.fill(city(), "udaipur");
    await userEvent.click(screen.getByLabelText("Venue"));
    await press("Cancel");
    await formGone();
    await openForm("Kitchen Tea");
    expect(city().value).toBe("");
    await save();
    await formGone();
    expect(server.previews()).toEqual([]);
  });

  it("leaves the field out for an API whose events read carries no place", async () => {
    const form = await openTea(OLDER);
    expect(within(form).getByLabelText("Address")).toBeTruthy();
    expect(within(form).queryByRole("combobox", { name: /^City/ })).toBeNull();
    await userEvent.fill(screen.getByLabelText("Address"), "12 Chapel Street");
    await save();
    await formGone();
    expect(sent()?.[0]).not.toHaveProperty("place");
  });

  it("chooses a town with Enter, and saves only when Save is pressed", async () => {
    await openTea();
    await pickJaipur();
    expect(city().value).toBe("Jaipur, India");
    expect(server.previews()).toEqual([]);
    await save();
    await formGone();
    expect(sent()).toMatchObject([{ id: "evt_tea", place: JAIPUR, timezone: "Australia/Sydney" }]);
    expect(screen.getByText(/Jaipur, India$/)).toBeTruthy();
  });

  it("asks before a stored city goes, and keeps the form as it was on Cancel", async () => {
    const form = await openTea({ ...TEA, place: JAIPUR });
    expect(city().value).toBe("Jaipur, India");
    server.state.preview = {
      loses: true,
      warnings: ['Event "Kitchen Tea" would lose its city.'],
    };
    await userEvent.clear(city());
    await save();
    const dialog = await screen.findByRole("dialog", { name: "Save Kitchen Tea?" });
    expect(within(dialog).getByRole("listitem").textContent).toBe(
      'Event "Kitchen Tea" would lose its city.',
    );
    expect(sent()).toMatchObject([{ place: null }]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.applies()).toEqual([]);
    expect(form.isConnected).toBe(true);
    expect(city().value).toBe("");

    await save();
    const again = await screen.findByRole("dialog", { name: "Save Kitchen Tea?" });
    await userEvent.click(within(again).getByRole("button", { name: "Save" }));
    await formGone();
    expect(server.applies()).toHaveLength(1);
  });

  it("offers its towns over the form, in both themes", async () => {
    await openTea();
    const open = async () => {
      await userEvent.clear(city());
      await userEvent.fill(city(), "jai");
      const list = await screen.findByRole("listbox");
      await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(2));
    };
    await open();
    await pictures("event-form-list-open", open);
  });

  it("says when a town moved a new event's clock, in both themes", async () => {
    const form = await addEvent();
    await pickJaipur();
    const line = await within(form).findByText(
      "This event is now in India time (GMT+5:30), set under Time zone.",
    );
    expect(line.closest("[aria-live=polite]")).toBeTruthy();
    expect(city().getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    expect(zone().value).toBe("Asia/Kolkata");
    await pictures("event-form-chosen");
  });

  it.each([
    [1280, 700],
    [390, 700],
  ])("shows that line clear of the form's foot at %ipx", async (width, height) => {
    const form = await addEvent();
    await resizeEvents(width, height);
    city().focus({ preventScroll: true });
    const foot = form.querySelector<HTMLElement>("[data-event-foot]")!;
    const over = foot.getBoundingClientRect().top - city().getBoundingClientRect().bottom - 4;
    const scroller =
      width === 1280 ? form.closest("[data-bench-side]")! : document.scrollingElement!;
    scroller.scrollBy({ top: -over, behavior: "instant" });
    await pickJaipur();
    const line = await within(form).findByText(/^This event is now in India time/);
    await settle();
    expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      foot.getBoundingClientRect().top,
    );
  });

  it("puts a city back on Escape with the clock it gave the event", async () => {
    await addEvent();
    await userEvent.fill(screen.getByLabelText("Name"), "Sangeet");
    await startsIn("July");
    await pickJaipur();
    await userEvent.clear(city());
    await waitFor(() => expect(zone().value).toBe(browserTimeZone()));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(city().value).toBe("Jaipur, India"));
    expect(zone().value).toBe("Asia/Kolkata");
    await save();
    await formGone();
    expect(sent()?.at(-1)).toMatchObject({
      name: "Sangeet",
      place: JAIPUR,
      timezone: "Asia/Kolkata",
      startAt: expect.stringMatching(/-07-15T16:00:00\+05:30$/),
    });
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
    await addEvent();
    await userEvent.fill(city(), "jaipur");
    await userEvent.click(screen.getByLabelText("Address"));
    await userEvent.selectOptions(zone(), "Asia/Dubai");
    await land();
    await waitFor(() => expect(city().value).toBe("Jaipur, India"));
    expect(zone().value).toBe("Asia/Dubai");
  });

  it("says no more of a town's clock once another zone is picked by hand", async () => {
    const form = await addEvent();
    await pickJaipur();
    await within(form).findByText(/^This event is now in India time/);
    await userEvent.selectOptions(zone(), "Asia/Tokyo");
    await waitFor(() => expect(within(form).queryByText(/^This event is now in/)).toBeNull());
  });

  it("says nothing when the event was on the town's clock under its other name", async () => {
    const form = await addEvent();
    await userEvent.selectOptions(zone(), "Asia/Calcutta");
    await pickJaipur();
    expect(city().value).toBe("Jaipur, India");
    expect(within(form).queryByText(/^This event/)).toBeNull();
  });

  it("takes no town that lands once its form is closed, or another event's is open", async () => {
    const land = holdJaipur();
    await addEvent();
    await userEvent.fill(city(), "jaipur");
    await userEvent.click(screen.getByLabelText("Address"));
    await press("Cancel");
    await formGone();
    await press("Add event");
    await eventForm();
    await userEvent.fill(city(), "jaipur");
    await openForm("Kitchen Tea");
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Kitchen Tea"),
    );
    await land();
    expect(city().value).toBe("");
    await save();
    await formGone();
    expect(server.previews()).toEqual([]);
    await press("Add event");
    await eventForm();
    expect(city().value).toBe("");
    expect(zone().value).toBe(browserTimeZone());
  });

  it("says a saved event's clock stays, while the city keeps another", async () => {
    const form = await openTea();
    await pickJaipur();
    const line = await within(form).findByText(
      "This event stays in Sydney time (GMT+11). Change it under Time zone.",
    );
    expect(line.closest("[aria-live=polite]")).toBeTruthy();
    expect(city().getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    expect(zone().value).toBe("Australia/Sydney");
    await pictures("event-form-zone-stays");
    await pickCity("melbourne", "Melbourne, Victoria, Australia");
    await waitFor(() => expect(within(form).queryByText(/stays in/)).toBeNull());
    expect(city().value).toBe("Melbourne, Australia");
    expect(zone().value).toBe("Australia/Sydney");
  });

  it("says its list did not load, in both themes", async () => {
    files.mockImplementation(() => new Response("Busy", { status: 503 }));
    const form = await openTea();
    await userEvent.fill(city(), "jaipur");
    expect(await within(form).findByRole("button", { name: "Try again" })).toBeTruthy();
    await pictures("event-form-not-loaded");

    const asks = files.mock.calls.length;
    await press("Try again");
    await waitFor(() => expect(files.mock.calls.length).toBeGreaterThan(asks));
    await within(form).findByRole("button", { name: "Try again" });
    await pictures("event-form-not-loaded-again");

    await save();
    expect(await within(form).findByText("Try again, or clear the field.")).toBeTruthy();
    await pictures("event-form-refused-not-loaded", save);
  });

  it("says Paris time in words for a new event in July, in both themes", async () => {
    const form = await addEvent();
    await startsIn("July");
    await pickCity("paris", "Paris, Île-de-France, France");
    const line = "This event is now in France time (GMT+2), set under Time zone.";
    expect(await within(form).findByText(line)).toBeTruthy();
    await pictures("event-form-paris-july");
  });
});
