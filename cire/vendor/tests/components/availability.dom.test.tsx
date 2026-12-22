import "@testing-library/jest-dom/vitest";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION } = await import("../test-support/dashboard");
  const { calendarFetch } = await import("../test-support/calendar-api");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: calendarFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import { loadAvailabilityPanel } from "../../src/components/OrgView";
import VendorApp from "../../src/components/VendorApp";
import {
  api,
  calendar,
  FIRST,
  gate,
  MARKED,
  resetApi,
  storedDays,
} from "../test-support/calendar-api";
import { LISTING, ORGS } from "../test-support/dashboard";

const [ORG, OTHER] = [ORGS[0]!, ORGS[1]!];
const PANE = `/#/orgs/${ORG.id}/availability`;

beforeAll(async () => {
  await loadAvailabilityPanel();
}, 30_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(Date.parse("2026-12-08T09:00:00Z"));
  resetApi();
  api.calendars.set(ORG.id, calendar(MARKED));
  api.calendars.set(OTHER.id, calendar());
});
afterEach(() => {
  cleanup();
  resetToasts();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

const open = async (at: string, shows: RegExp) => {
  history.replaceState(null, "", at);
  render(() => <VendorApp />);
  await screen.findByText(shows, {}, { timeout: 5_000 });
};
const openPane = () => open(PANE, /^December 2026$/);

const day = (words: string) => screen.getByRole("gridcell", { name: new RegExp(`\\b${words}`) });
const heading = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}:`) });
const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const save = () => screen.getByRole("button", { name: /^Sav/ });
const tab = (name: string) =>
  within(screen.getByRole("group", { name: ORG.name })).getByRole("button", { name });
const unsaved = (text: string) => screen.findByText(text);

describe("marking days", () => {
  it("opens on Availability when the page is loaded on its address", async () => {
    await openPane();
    expect(tab("Availability")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeVisible();
  });

  it("marks a day in the picked status, clears it again, and sends one save", async () => {
    await openPane();
    pick("Tentative");
    fireEvent.click(day("16 December 2026"));
    expect(day("16 December 2026")).toHaveAccessibleName(/Tentative, not saved/);
    fireEvent.click(day("16 December 2026"));
    expect(day("16 December 2026")).toHaveAccessibleName(/not marked$/);
    expect(save()).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(day("16 December 2026"));
    fireEvent.click(day("12 December 2026"));
    await unsaved("2 unsaved days");
    fireEvent.click(save());
    await unsaved("Nothing to save");
    expect(api.sent).toEqual([
      [
        { date: "2026-12-16", status: "tentative" },
        { date: "2026-12-12", status: "tentative" },
      ],
    ]);
    expect(day("12 December 2026")).toHaveAccessibleName(/Tentative$/);
  });

  it("fills only the unmarked days under a weekday, so a booking stays", async () => {
    await openPane();
    pick("Available");
    fireEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
    expect(day("26 December 2026")).toHaveAccessibleName(/Available, not saved/);
    await unsaved("1 unsaved day");

    fireEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
    expect(day("19 December 2026")).toHaveAccessibleName(/not marked, not saved/);
    expect(day("26 December 2026")).toHaveAccessibleName(/not marked$/);

    pick("Clear");
    fireEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/not marked, not saved/);
  });

  it("leaves a booking made elsewhere since the page was read, and shows it once a heading's days are saved", async () => {
    await openPane();
    fireEvent.click(heading("Saturdays"));
    expect(day("26 December 2026")).toHaveAccessibleName(/Available, not saved/);
    api.calendars.set(ORG.id, calendar({ ...MARKED, "2026-12-26": "booked" }));
    fireEvent.click(save());
    await unsaved("Nothing to save");
    expect(day("26 December 2026")).toHaveAccessibleName(/Booked$/);
    expect(storedDays(ORG.id)["2026-12-26"]).toBe("booked");
  });

  it.each([
    [["2026-12-26"], "1 day another member had changed was left as it is."],
    [["2026-12-23", "2026-12-26"], "2 days another member had changed were left as they are."],
  ])("says how many days a save left to another member: %j", async (elsewhere, said) => {
    await openPane();
    fireEvent.click(heading("Wednesdays"));
    fireEvent.click(heading("Saturdays"));
    fireEvent.click(day("17 December 2026"));
    api.calendars.set(
      ORG.id,
      calendar({
        ...MARKED,
        "2026-12-17": "booked",
        ...Object.fromEntries(elsewhere.map((date) => [date, "booked" as const])),
      }),
    );
    fireEvent.click(save());
    await unsaved("Nothing to save");
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]!.message).toBe(`Calendar saved. ${said}`);
    expect(storedDays(ORG.id)["2026-12-17"]).toBe("available");
  });

  it("changes nothing from a heading whose days all hold another status", async () => {
    api.calendars.set(
      ORG.id,
      calendar({
        "2026-12-12": "booked",
        "2026-12-19": "booked",
        "2026-12-26": "booked",
      }),
    );
    await openPane();
    pick("Available");
    expect(heading("Saturdays")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(heading("Saturdays"));
    await unsaved("Nothing to save");
  });

  it("keeps the marks when a save fails, says so, and saves them when pressed again", async () => {
    api.answers = [500];
    await openPane();
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("1 day wasn't saved.");
    expect(day("16 December 2026")).toHaveAccessibleName(/Available, not saved/);
    fireEvent.click(save());
    await unsaved("Nothing to save");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.sent).toHaveLength(2);
  });

  it("asks for a minute when it has sent too many", async () => {
    api.answers = [429];
    await openPane();
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("Wait a minute");
  });

  it("splits a save over 200 days, and keeps only the days of the part that failed", async () => {
    api.calendars.set(ORG.id, calendar());
    api.answers = [200, 500];
    await openPane();
    const next = screen.getByRole("button", { name: "Next month" });
    for (let month = 0; month < 8; month++) {
      for (const name of [
        "Sundays",
        "Mondays",
        "Tuesdays",
        "Wednesdays",
        "Thursdays",
        "Fridays",
        "Saturdays",
      ]) {
        fireEvent.click(heading(name));
      }
      fireEvent.click(next);
    }
    const total = 25 + 31 + 28 + 31 + 30 + 31 + 30 + 31;
    await unsaved(`${total} unsaved days`);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain(
      `Saved 200 days, but not the other ${total - 200}`,
    );
    expect(api.sent.map((changes) => changes.length)).toEqual([200, total - 200]);
    await unsaved(`${total - 200} unsaved days`);
    fireEvent.click(save());
    await unsaved("Nothing to save");
    expect(api.sent[2]).toEqual(api.sent[1]);
  });

  it("keeps a day marked while the save is on its way", async () => {
    const answer = gate();
    api.holdSave = answer.shut;
    await openPane();
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(save());
    pick("Booked");
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(day("17 December 2026"));
    answer.open();
    await unsaved("2 unsaved days");
    expect(day("16 December 2026")).toHaveAccessibleName(/Booked, not saved/);
  });

  it("discards every unsaved day", async () => {
    await openPane();
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(day("12 December 2026"));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await unsaved("Nothing to save");
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
  });

  it("keeps unsaved days across the organisation's panes, and carries none to another", async () => {
    await openPane();
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(tab("Listing"));
    fireEvent.click(tab("Billing"));
    fireEvent.click(tab("Availability"));
    expect(day("16 December 2026")).toHaveAccessibleName(/Available, not saved/);

    history.replaceState(null, "", `/#/orgs/${OTHER.id}/availability`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await screen.findByRole("group", { name: OTHER.name });
    await screen.findByText("Nothing to save");
    expect(day("16 December 2026")).toHaveAccessibleName(/not marked$/);
  });
});

describe("the way in from the listing", () => {
  it("prompts a live listing with no coming day, opens the calendar, and goes once a day is saved", async () => {
    api.calendars.set(ORG.id, calendar({ [FIRST]: "available" }));
    await open(`/#/orgs/${ORG.id}`, /which days you're free/);
    fireEvent.click(screen.getByRole("button", { name: "Mark your days" }));
    await screen.findByRole("grid");
    expect(location.hash).toBe(`#/orgs/${ORG.id}/availability`);
    fireEvent.click(day("16 December 2026"));
    fireEvent.click(save());
    await unsaved("Nothing to save");
    fireEvent.click(tab("Listing"));
    expect(screen.queryByText(/which days you're free/)).toBeNull();
  });

  it.each([
    ["a draft", calendar({}, { listed: "draft" })],
    ["a calendar with a coming day", calendar(MARKED)],
    ["a claim not yet confirmed", calendar({}, { state: "awaiting_confirmation" })],
  ])("does not prompt %s", async (_what, held) => {
    api.calendars.set(ORG.id, held);
    await open(`/#/orgs/${ORG.id}`, /Save listing/);
    await waitFor(() => expect(api.reads).toBe(1));
    expect(screen.queryByText(/which days you're free/)).toBeNull();
  });

  it.each([
    ["a first listing", undefined],
    ["a draft", calendar({}, { listed: "draft" })],
  ])("reads the calendar again once %s is saved", async (_what, before) => {
    api.listing = LISTING;
    if (before) api.calendars.set(ORG.id, before);
    else api.calendars.delete(ORG.id);
    await open(`/#/orgs/${ORG.id}`, /Save listing/);
    api.calendars.set(ORG.id, calendar());
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    expect(await screen.findByText(/which days you're free/)).toBeVisible();
  });

  it("shows the way back to the listing when there is none, and tries a failed read again", async () => {
    api.readStatus = 500;
    api.calendars.delete(ORG.id);
    await open(PANE, /couldn't be read/);
    api.readStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/There is no listing yet/);
    fireEvent.click(screen.getByRole("button", { name: "Open the listing" }));
    expect(location.hash).toBe(`#/orgs/${ORG.id}`);
  });
});
