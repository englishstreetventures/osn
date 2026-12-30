import { isMainThread } from "node:worker_threads";

import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterAll, afterEach, expect, it, vi } from "vitest";

import DatePicker from "../../src/components/DatePicker";
import MonthField from "../../src/components/MonthField";
import Overview from "../../src/components/Overview";
import RegistryView from "../../src/components/RegistryView";
import { MONTHS } from "../../src/components/setup/scene/months";
import { setCachedBudget } from "../../src/lib/budget-store";
import { monthWords } from "../../src/lib/checklist-groups";
import { dayWords } from "../../src/lib/due-dates";
import { formatEventDay } from "../../src/lib/event-day";
import { dayInFull } from "../../src/lib/event-days";
import { formatDay } from "../../src/lib/event-display";
import { setCachedGuests } from "../../src/lib/guests-store";
import { type RegistrySnapshot, setCachedRegistry } from "../../src/lib/registry-store";
import { dayHeading, zonedTime } from "../../src/lib/run-sheet-display";
import { formatMonth } from "../../src/lib/wedding-month";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));
vi.mock("../../src/components/GettingStarted", () => ({ default: () => null }));

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch: async () => new Response(null, { status: 404 }) }),
}));

afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(cleanup);

it.runIf(isMainThread)("reads this file's clock west of UTC", () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Los_Angeles");
});

it("prints a month as the month it is", () => {
  expect(formatMonth("2027-06")).toBe("June 2027");
});

it("prints an event's day as the day it is", () => {
  expect(formatEventDay("2027-06-01")).toBe("Tuesday 1 June 2027");
});

it("prints the days the lists use as they are", () => {
  expect(dayWords("2027-05-01")).toBe("1 May");
  expect(dayInFull("2027-06-01")).toBe("Tuesday 1 June");
  expect(formatDay("2027-05-01")).toBe("Sat, 1 May 2027");
  expect(dayHeading("2099-06-01")).toBe("Monday 1 June 2099");
  expect(monthWords("2099-06", 0)).toBe("June 2099");
});

it.runIf(isMainThread)("reads this year and month where the reader is, not in UTC", () => {
  const newYearsEve = isoToEpochMilliseconds("2027-01-01T03:00:00Z");
  expect(dayHeading("2026-12-31", newYearsEve)).toBe("Thursday 31 December");
  expect(dayHeading("2027-01-01", newYearsEve)).toBe("Friday 1 January 2027");
  expect(monthWords("2027-11", newYearsEve)).toBe("November");
  expect(monthWords("2027-12", newYearsEve)).toBe("December 2027");
});

it("names the day of a run time in a zone this runtime does not know", () => {
  expect(zonedTime("2027-06-01T10:00:00+10:00", "AEST-ish")?.day).toBe("Tue 1 Jun");
});

it("names the days in the record of gifts as they are", async () => {
  setCachedRegistry("wed_1", {
    items: [],
    gifts: [],
    currency: "AUD",
    giftSummary: {
      sweptOn: "2026-06-01",
      firstGiftOn: "2025-05-01",
      lastGiftOn: "2025-07-01",
      claims: { reserved: 1, purchased: 0 },
      contributions: { count: 0, totals: [] },
    },
  } as unknown as RegistrySnapshot);
  render(() => <RegistryView weddingId="wed_1" weddingSlug="wed-1" view="gifts" canEdit />);
  const line = await screen.findByText(/Gifts arrived between/);
  expect(line.textContent).toMatch(/May 1, 2025.*July 1, 2025|1 May 2025.*1 July 2025/);
});

it("names the twelve months in order", () => {
  expect([MONTHS[0], MONTHS[11]]).toEqual([
    { value: "01", short: "Jan", long: "January" },
    { value: "12", short: "Dec", long: "December" },
  ]);
  render(() => <MonthField label="Month" value="2099-06" onChange={() => {}} />);
  const month = screen.getByRole<HTMLSelectElement>("combobox", { name: "Month" });
  expect(month.selectedOptions[0]!.text).toBe("June");
  expect([...month.options].map(({ text }) => text).slice(-12)).toEqual(
    MONTHS.map(({ long }) => long),
  );
});

it("draws the picker's date, its month and each day of its grid as they are", async () => {
  render(() => <DatePicker label="Day" value="2027-06-01" onChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Day: Tuesday,? 1 June 2027$/ }));
  expect(await screen.findByRole("grid", { name: "June 2027" })).toBeTruthy();
  const first = screen.getByRole("gridcell", { name: /^Tuesday,? 1 June 2027$/ });
  expect(first.textContent).toBe("1");
  expect(first.getAttribute("aria-selected")).toBe("true");
  expect(screen.getAllByRole("gridcell")[0]!.getAttribute("aria-label")).toMatch(
    /^Sunday,? 30 May 2027$/,
  );
});

it("dates a payment on the Overview by its day", async () => {
  setCachedGuests("wed_1", [{ familyId: "fam_a", firstName: "Al" } as never]);
  setCachedBudget("wed_1", {
    items: [],
    payments: [
      {
        id: "p1",
        budgetItemId: "b1",
        label: "Balance",
        amountMinor: 100,
        dueAt: "2020-05-01",
        paidAt: null,
        createdAt: 1,
      },
    ],
    budgetTotalMinor: 100_000,
    currency: "AUD",
  });
  render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
  expect((await screen.findByText(/Next: Balance/)).textContent).toBe("Next: Balance · due 1 May");
});
