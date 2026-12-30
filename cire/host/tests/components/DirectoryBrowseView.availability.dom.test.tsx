import "@testing-library/jest-dom/vitest";
import { AuthExpiredError } from "@shared/rp-auth";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
}));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { redirectToLogin } from "../../src/lib/api";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { calendar, DAYS, EVENTS, json, LISTING, listings } from "../test-support/vendor-days";

let answer: () => Response | Promise<Response>;
let rows: unknown[];

beforeAll(async () => {
  await import("../../src/components/ListingAvailability");
}, 60_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds("2026-12-08T09:00:00Z"));
  vi.mocked(redirectToLogin).mockClear();
  rows = listings();
  answer = () => json({ availability: calendar() });
  authFetch.mockImplementation(async (url: string) =>
    new URL(url, location.href).pathname.endsWith("/availability")
      ? answer()
      : json({ listings: rows, total: rows.length }),
  );
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  authFetch.mockReset();
  vi.useRealTimers();
});

const openListing = async () => {
  render(() => <DirectoryBrowseView weddingId="w1" canEdit={true} />);
  const card = (await screen.findByText("Acme Venue")).closest("li")!;
  fireEvent.click(within(card).getByRole("button", { name: "View" }));
  return within(await screen.findByRole("dialog", { name: "Acme Venue" }));
};

describe("a vendor's calendar in its opened listing", () => {
  it("opens on the first coming event's month, marked or not", async () => {
    const party = EVENTS.find((event) => event.eventId === "ev_party")!;
    answer = () => json({ availability: calendar(DAYS, [party]) });
    const dialog = await openListing();
    expect(await dialog.findByRole("grid", { name: "April 2027" })).toBeVisible();
    expect(dialog.getByRole("gridcell", { name: /^Saturday,? 10 April/ })).toHaveAccessibleName(
      /not marked, your Sydney party$/,
    );
  });

  it("opens on this month with no event to come", async () => {
    answer = () => json({ availability: calendar(DAYS, []) });
    const dialog = await openListing();
    expect(await dialog.findByRole("grid", { name: "December 2026" })).toBeVisible();
  });

  it("says a calendar didn't load, and reads it again on request", async () => {
    answer = () => json({ error: "x" }, 500);
    const dialog = await openListing();
    expect(await dialog.findByText(/calendar didn't load/)).toBeVisible();
    answer = () => json({ availability: calendar() });
    fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
    expect(await dialog.findByRole("grid", { name: "February 2027" })).toBeVisible();
  });

  it("reads it again from an event's line, and opens on that event's month", async () => {
    answer = () => json({ error: "x" }, 500);
    const dialog = await openListing();
    await dialog.findByText(/calendar didn't load/);
    answer = () => json({ availability: calendar() });
    fireEvent.click(dialog.getByRole("button", { name: /^Farewell brunch/ }));
    expect(await dialog.findByRole("grid", { name: "March 2027" })).toBeVisible();
  });

  it("draws nothing of a calendar before the API sends one", async () => {
    rows = [LISTING];
    const dialog = await openListing();
    expect(dialog.queryByRole("heading", { name: "Availability" })).toBeNull();
    expect(
      authFetch.mock.calls.filter(([url]) => String(url).endsWith("/availability")),
    ).toHaveLength(0);
  });

  it("opens on a coming event's month, not a passed one's", async () => {
    const passed = { eventId: "ev_haldi", eventName: "Haldi", day: "2026-12-07" };
    vi.setSystemTime(isoToEpochMilliseconds("2027-01-08T09:00:00Z"));
    answer = () => json({ availability: calendar(DAYS, [passed, ...EVENTS]) });
    const dialog = await openListing();
    expect(await dialog.findByRole("grid", { name: "February 2027" })).toBeVisible();
  });

  it("takes each event's answer from the calendar once it is read, over the page's", async () => {
    let send: (res: Response) => void = () => {};
    answer = () => new Promise((resolve) => (send = resolve));
    const dialog = await openListing();
    const mehndi = await dialog.findByRole("button", { name: /^Mehndi/ });
    expect(mehndi).toHaveTextContent("Tentative");
    const days = [{ date: "2027-02-12", status: "available" }];
    send(json({ availability: calendar(days) }));
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: /^Mehndi/ })).toHaveTextContent("Available"),
    );
    expect(dialog.queryByRole("button", { name: /^Ceremony/ })).toBeNull();
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["a 401", () => json({ error: "unauthorised" }, 401)],
    ["an expired session", () => Promise.reject(new AuthExpiredError())],
  ])("signs in again, once, when %s answers its read", async (_what, refuse) => {
    answer = refuse;
    const dialog = await openListing();
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(dialog.queryByText(/calendar didn't load/)).toBeNull();
  });
});
