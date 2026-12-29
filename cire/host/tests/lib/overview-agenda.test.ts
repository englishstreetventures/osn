import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { buildAgenda, toLocalDateKey, type AgendaInput } from "../../src/lib/overview-agenda";

const NOW = isoToEpochMilliseconds("2026-07-16T09:00:00");

function input(over: Partial<AgendaInput>): AgendaInput {
  return {
    events: [],
    payments: [],
    tasks: [],
    now: NOW,
    currency: "AUD",
    horizonDays: 90,
    limit: 6,
    ...over,
  };
}

describe("toLocalDateKey", () => {
  it("normalises ISO datetime, YYYY-MM-DD, and ms-epoch to a local date key", () => {
    expect(toLocalDateKey("2026-08-03")).toBe("2026-08-03");
    expect(
      toLocalDateKey(epochMillisecondsToIso(isoToEpochMilliseconds("2026-08-03T12:00:00"))),
    ).toBe("2026-08-03");
    expect(toLocalDateKey(isoToEpochMilliseconds("2026-08-03T00:00:00"))).toBe("2026-08-03");
  });

  it("returns null for garbage", () => {
    expect(toLocalDateKey("not-a-date")).toBeNull();
    expect(toLocalDateKey(Number.NaN)).toBeNull();
  });

  it.each([
    ["Australia/Sydney", "+275760-09-13T00:00:00.000Z"],
    ["America/Los_Angeles", "-271821-04-20T00:00:00.000Z"],
  ])("has no day for the furthest moment there is, read in %s", (zone, furthest) => {
    vi.stubEnv("TZ", zone);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    expect(toLocalDateKey(furthest)).toBeNull();
  });

  it("buckets ISO datetime with explicit offset to its LOCAL calendar day", () => {
    const lateLocal = isoToEpochMilliseconds("2026-08-03T23:30:00");
    expect(toLocalDateKey(epochMillisecondsToIso(lateLocal))).toBe("2026-08-03");
  });
});

describe("buildAgenda", () => {
  it("merges events, unpaid payments, and open tasks sorted ascending by date", () => {
    const a = buildAgenda(
      input({
        events: [
          {
            id: "e1",
            name: "Rehearsal",
            startAt: epochMillisecondsToIso(isoToEpochMilliseconds("2026-08-12T18:00:00")),
          },
        ],
        payments: [
          {
            id: "p1",
            label: "Venue balance",
            amountMinor: 800000,
            dueAt: "2026-08-03",
            paidAt: null,
          },
        ],
        tasks: [{ id: "t1", title: "Confirm florist", dueAt: "2026-08-09", status: "open" }],
      }),
    );
    expect(a.map((i) => i.label)).toEqual(["Venue balance", "Confirm florist", "Rehearsal"]);
    expect(a.map((i) => i.kind)).toEqual(["payment", "task", "event"]);
    expect(a[0]!.detail).toBe(
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: "AUD",
        maximumFractionDigits: 0,
      }).format(8000),
    );
    expect(a[0]!.key).toBe("payment:p1");
  });

  it("states a payment in the wedding's own minor unit", () => {
    const payment = (amountMinor: number) => [
      { id: "p1", label: "Deposit", amountMinor, dueAt: "2026-08-03", paidAt: null },
    ];
    const whole = (currency: string, major: number) =>
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
        maximumFractionDigits: 0,
      }).format(major);
    expect(buildAgenda(input({ currency: "JPY", payments: payment(50_000) }))[0]!.detail).toBe(
      whole("JPY", 50_000),
    );
    expect(buildAgenda(input({ currency: "KWD", payments: payment(50_000) }))[0]!.detail).toBe(
      whole("KWD", 50),
    );
    expect(buildAgenda(input({ currency: "AUD", payments: payment(50_000) }))[0]!.detail).toBe(
      whole("AUD", 500),
    );
  });

  it("excludes past events, paid payments, done tasks, and undated payments/tasks", () => {
    const a = buildAgenda(
      input({
        events: [
          {
            id: "e1",
            name: "Past party",
            startAt: epochMillisecondsToIso(isoToEpochMilliseconds("2026-06-01T00:00:00")),
          },
        ],
        payments: [
          { id: "p1", label: "Paid deposit", amountMinor: 1000, dueAt: "2026-08-01", paidAt: 123 },
          { id: "p2", label: "Undated", amountMinor: 1000, dueAt: null, paidAt: null },
        ],
        tasks: [
          { id: "t1", title: "Done task", dueAt: "2026-08-01", status: "done" },
          { id: "t2", title: "Undated task", dueAt: null, status: "open" },
        ],
      }),
    );
    expect(a).toEqual([]);
  });

  it("surfaces overdue payments/tasks first, oldest overdue at the top", () => {
    const a = buildAgenda(
      input({
        payments: [
          { id: "p1", label: "Overdue newer", amountMinor: 1, dueAt: "2026-07-10", paidAt: null },
          { id: "p2", label: "Overdue older", amountMinor: 1, dueAt: "2026-07-01", paidAt: null },
        ],
        tasks: [{ id: "t1", title: "Upcoming", dueAt: "2026-07-20", status: "open" }],
      }),
    );
    expect(a.map((i) => i.label)).toEqual(["Overdue older", "Overdue newer", "Upcoming"]);
    expect(a.map((i) => i.overdue)).toEqual([true, true, false]);
  });

  it("respects horizonDays (drops far-future upcoming) but keeps all overdue", () => {
    const a = buildAgenda(
      input({
        horizonDays: 30,
        payments: [
          { id: "p1", label: "Far future", amountMinor: 1, dueAt: "2026-12-01", paidAt: null },
          { id: "p2", label: "Overdue", amountMinor: 1, dueAt: "2026-06-01", paidAt: null },
        ],
      }),
    );
    expect(a.map((i) => i.label)).toEqual(["Overdue"]);
  });

  it("caps upcoming at limit but never caps overdue", () => {
    const a = buildAgenda(
      input({
        limit: 2,
        payments: [
          { id: "o1", label: "OD1", amountMinor: 1, dueAt: "2026-06-01", paidAt: null },
          { id: "o2", label: "OD2", amountMinor: 1, dueAt: "2026-06-02", paidAt: null },
          { id: "u1", label: "U1", amountMinor: 1, dueAt: "2026-07-20", paidAt: null },
          { id: "u2", label: "U2", amountMinor: 1, dueAt: "2026-07-21", paidAt: null },
          { id: "u3", label: "U3", amountMinor: 1, dueAt: "2026-07-22", paidAt: null },
        ],
      }),
    );
    expect(a.map((i) => i.label)).toEqual(["OD1", "OD2", "U1", "U2"]);
  });

  it("breaks same-date ties by kind (event<payment<task) then label", () => {
    const day = "2026-08-05";
    const a = buildAgenda(
      input({
        events: [
          {
            id: "e1",
            name: "Zeta event",
            startAt: epochMillisecondsToIso(isoToEpochMilliseconds("2026-08-05T10:00:00")),
          },
        ],
        payments: [{ id: "p1", label: "Alpha payment", amountMinor: 1, dueAt: day, paidAt: null }],
        tasks: [{ id: "t1", title: "Beta task", dueAt: day, status: "open" }],
      }),
    );
    expect(a.map((i) => i.kind)).toEqual(["event", "payment", "task"]);
  });

  it("returns [] for empty input", () => {
    expect(buildAgenda(input({}))).toEqual([]);
  });

  it("includes items dated exactly today (not excluded as past) and not overdue", () => {
    const a = buildAgenda(
      input({
        tasks: [{ id: "t1", title: "Today task", dueAt: "2026-07-16", status: "open" }],
      }),
    );
    expect(a.map((i) => i.label)).toEqual(["Today task"]);
    expect(a[0]!.overdue).toBe(false);
  });
});
