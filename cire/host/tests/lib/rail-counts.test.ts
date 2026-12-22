import { describe, expect, it } from "vitest";

import { checklistCount, guestsCount, railCounts, vendorsCount } from "../../src/lib/rail-counts";
import type { RsvpEvent } from "../../src/lib/rsvps-store";
import type { TaskRow } from "../../src/lib/tasks-store";
import type { Tier } from "../../src/lib/tiers";
import type { VendorRow } from "../../src/lib/vendors-store";

const NOW = new Date(2026, 9, 1, 9, 0, 0).getTime();

const day = (offset: number): string => {
  const d = new Date(2026, 9, 1 + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const event = (invited: number, responded: number): RsvpEvent => ({
  id: `evt_${invited}_${responded}`,
  name: "Event",
  invited,
  attending: responded,
  declined: 0,
  maybe: 0,
  responded,
  noResponse: invited - responded,
  guests: [],
  unresponded: [],
});

const task = (
  status: TaskRow["status"],
  dueAt: string | null,
): Pick<TaskRow, "status" | "dueAt"> => ({
  status,
  dueAt,
});

const vendor = (status: VendorRow["status"]): Pick<VendorRow, "status"> => ({ status });

describe("guestsCount", () => {
  it("sums replies and invitations across events, as Overview's meter does", () => {
    expect(guestsCount([event(2, 1), event(2, 0)])).toEqual({
      shown: "1/4",
      spoken: "1 of 4 replied",
    });
  });

  it("shows the ratio once anyone is invited, a reply or not", () => {
    expect(guestsCount([event(120, 0)])?.shown).toBe("0/120");
  });

  it("shows nothing when nobody is invited, or the replies are not read", () => {
    expect(guestsCount([event(0, 0)])).toBeNull();
    expect(guestsCount([])).toBeNull();
    expect(guestsCount(null)).toBeNull();
  });
});

describe("checklistCount", () => {
  it("counts an open task due within 14 days, on local days, the 14th included", () => {
    expect(checklistCount([task("open", day(14))], NOW)?.shown).toBe("1 due");
    expect(checklistCount([task("open", day(15))], NOW)).toBeNull();
  });

  it("counts an overdue open task", () => {
    expect(checklistCount([task("open", day(-3))], NOW)?.shown).toBe("1 due");
  });

  it("leaves out a done task, and a task with no due date", () => {
    expect(checklistCount([task("done", day(1)), task("open", null)], NOW)).toBeNull();
  });

  it("names one task and several", () => {
    expect(checklistCount([task("open", day(1))], NOW)?.spoken).toBe("1 task due within 14 days");
    expect(checklistCount([task("open", day(1)), task("open", day(2))], NOW)?.spoken).toBe(
      "2 tasks due within 14 days",
    );
  });

  it("shows nothing before the tasks are read", () => {
    expect(checklistCount(null, NOW)).toBeNull();
  });
});

describe("vendorsCount", () => {
  it("counts vendors being researched, contacted or quoted, not booked or declined", () => {
    expect(
      vendorsCount([
        vendor("researching"),
        vendor("contacted"),
        vendor("quoted"),
        vendor("booked"),
        vendor("declined"),
      ]),
    ).toEqual({ shown: "3 to book", spoken: "3 vendors to book" });
  });

  it("names one vendor, and shows nothing at zero", () => {
    expect(vendorsCount([vendor("quoted")])?.spoken).toBe("1 vendor to book");
    expect(vendorsCount([vendor("booked")])).toBeNull();
    expect(vendorsCount(null)).toBeNull();
  });
});

describe("railCounts", () => {
  const input = {
    replies: [event(2, 1)],
    tasks: [task("open", day(1))],
    vendors: [vendor("quoted")],
    now: NOW,
  };

  const counted = (tier: Tier) =>
    Object.entries(railCounts({ ...input, tier }))
      .filter(([, count]) => count !== undefined)
      .map(([module]) => module)
      .toSorted();

  it("gives a locked module no count, whatever its rows", () => {
    expect(counted("ivory")).toEqual(["guests"]);
    expect(counted("gold")).toEqual(["checklist", "guests"]);
    expect(counted("crimson")).toEqual(["checklist", "guests", "vendors"]);
  });
});
