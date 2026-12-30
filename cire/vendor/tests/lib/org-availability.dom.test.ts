import { AuthExpiredError } from "@shared/rp-auth";
import { Temporal } from "@shared/temporal";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
}));

import { redirectToLogin } from "../../src/lib/api";
import {
  createOrgAvailability,
  type DayStatus,
  type OrgAvailability,
} from "../../src/lib/org-availability";
import {
  api,
  calendar,
  calendarFetch,
  gate,
  resetApi,
  storedDays,
} from "../test-support/calendar-api";

const ORG = "org_rosewood";
const BOOKED = "2026-12-12";
const SATURDAY = "2026-12-26";
const DAY = "2026-12-16";
const OTHER_DAY = "2026-12-17";

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  flush();
};

async function open(authFetch: typeof calendarFetch = calendarFetch) {
  let dispose: () => void = () => {};
  const held = createRoot((d) => {
    dispose = d;
    return createOrgAvailability(authFetch, ORG);
  });
  await settle();
  return { held, dispose };
}

const press = (held: OrgAvailability, date: string, status: DayStatus | null) => {
  held.change([{ date, status }]);
  flush();
};
const pressHeading = (
  held: OrgAvailability,
  date: string,
  status: DayStatus | null,
  from: DayStatus | null,
) => {
  held.change([{ date, status, from }]);
  flush();
};
const save = async (held: OrgAvailability) => {
  const saved = held.save();
  await settle();
  return saved;
};
const shown = (held: OrgAvailability, date: string) => held.days().get(date) ?? null;
const unsaved = (held: OrgAvailability) => [...held.unsaved()];
const bookElsewhere = (date: string) =>
  api.calendars.set(ORG, calendar({ ...storedDays(ORG), [date]: "booked" }));

const many = Array.from({ length: 237 }, (_, i) =>
  Temporal.PlainDate.from("2027-01-01").add({ days: i }).toString(),
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(redirectToLogin).mockClear();
  resetApi();
  api.calendars.set(ORG, calendar({ [BOOKED]: "booked" }));
});
afterEach(() => vi.useRealTimers());

describe("a weekday heading's marks, and a day's", () => {
  it("leaves a booking another member made since the read, and shows it", async () => {
    const { held } = await open();
    bookElsewhere(SATURDAY);
    pressHeading(held, SATURDAY, "available", null);
    press(held, DAY, "tentative");
    expect(await save(held)).toEqual({ leftAlone: 1 });
    expect(api.sent).toEqual([
      [
        { date: SATURDAY, status: "available", from: null },
        { date: DAY, status: "tentative" },
      ],
    ]);
    expect(shown(held, SATURDAY)).toBe("booked");
    expect(unsaved(held)).toEqual([]);
  });

  it("names the saved mark a heading would clear, not the unsaved one over it", async () => {
    const { held } = await open();
    press(held, BOOKED, "available");
    pressHeading(held, BOOKED, null, "available");
    await save(held);
    expect(api.sent).toEqual([[{ date: BOOKED, status: null, from: "booked" }]]);
    expect(storedDays(ORG)).toEqual({});
  });

  it("sends a heading's day without it once that day is pressed itself", async () => {
    const { held } = await open();
    bookElsewhere(SATURDAY);
    pressHeading(held, SATURDAY, "available", null);
    press(held, SATURDAY, "tentative");
    await save(held);
    expect(api.sent).toEqual([[{ date: SATURDAY, status: "tentative" }]]);
    expect(storedDays(ORG)[SATURDAY]).toBe("tentative");
  });

  it("gives a heading's day way to another member's mark a read brings, and keeps a day's own", async () => {
    const { held } = await open();
    pressHeading(held, SATURDAY, "available", null);
    press(held, DAY, "available");
    bookElsewhere(SATURDAY);
    bookElsewhere(DAY);
    held.refresh();
    await settle();
    expect(shown(held, SATURDAY)).toBe("booked");
    expect(shown(held, DAY)).toBe("available");
    expect(unsaved(held)).toEqual([DAY]);
  });

  it("clears with a heading the days it marked while their save was on its way", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    pressHeading(held, SATURDAY, "available", null);
    void held.save();
    pressHeading(held, SATURDAY, null, "available");
    answer.open();
    await settle();
    expect(shown(held, SATURDAY)).toBeNull();
    expect(unsaved(held)).toEqual([SATURDAY]);
    await save(held);
    expect(storedDays(ORG)).toEqual({ [BOOKED]: "booked" });
    expect(unsaved(held)).toEqual([]);
  });

  it("drops a heading's clear made during a save that another member's booking won", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    pressHeading(held, SATURDAY, "available", null);
    bookElsewhere(SATURDAY);
    void held.save();
    pressHeading(held, SATURDAY, null, "available");
    answer.open();
    await settle();
    expect(shown(held, SATURDAY)).toBe("booked");
    expect(unsaved(held)).toEqual([]);
  });
});

describe("a day changed while a save is on its way", () => {
  it("keeps the undo of a day a later part of the save still names", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    held.change(many.map((date) => ({ date, status: "available" as const })));
    void held.save();
    const later = many[210]!;
    press(held, later, null);
    answer.open();
    await settle();
    expect(api.sent.map((changes) => changes.length)).toEqual([200, 37]);
    expect(storedDays(ORG)[later]).toBe("available");
    expect(shown(held, later)).toBeNull();
    expect(unsaved(held)).toEqual([later]);
  });

  it("keeps an undo over a read that answers before the save", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    press(held, DAY, "available");
    const before = api.calendars.get(ORG)!;
    void held.save();
    press(held, DAY, null);
    api.calendars.set(ORG, before);
    held.refresh();
    await settle();
    expect(unsaved(held)).toEqual([DAY]);
    answer.open();
    await settle();
    expect(shown(held, DAY)).toBeNull();
    expect(unsaved(held)).toEqual([DAY]);
  });

  it("forgets an undo once the part that named its day is refused", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    api.answers = [429];
    press(held, DAY, "available");
    press(held, OTHER_DAY, "available");
    void held.save();
    press(held, DAY, null);
    answer.open();
    await settle();
    expect(unsaved(held)).toEqual([OTHER_DAY]);
  });

  it("sends one request for two presses of Save", async () => {
    const { held } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    press(held, DAY, "available");
    void held.save();
    expect(await save(held)).toBeNull();
    flush();
    expect(held.saving()).toBe(true);
    answer.open();
    await settle();
    expect(api.sent).toHaveLength(1);
    expect(held.saving()).toBe(false);
  });

  it("sends the rest of a long save after the organisation is left", async () => {
    const { held, dispose } = await open();
    const answer = gate();
    api.holdSave = answer.shut;
    held.change(many.map((date) => ({ date, status: "available" as const })));
    void held.save();
    dispose();
    answer.open();
    await settle();
    expect(Object.keys(storedDays(ORG))).toHaveLength(238);
  });
});

describe("a save that fails", () => {
  it("splits a save over 200 days, and keeps only the days of the part that failed", async () => {
    const { held } = await open();
    api.answers = [200, 500];
    held.change(many.map((date) => ({ date, status: "available" as const })));
    flush();
    expect(unsaved(held)).toHaveLength(237);
    expect(await save(held)).toBeNull();
    expect(held.saveProblem()).toContain("Saved 200 days, but not the other 37");
    expect(api.sent.map((changes) => changes.length)).toEqual([200, 37]);
    expect(unsaved(held)).toEqual(many.slice(200));
    await save(held);
    expect(unsaved(held)).toEqual([]);
    expect(held.saveProblem()).toBeNull();
    expect(api.sent[2]).toEqual(api.sent[1]);
  });

  it("counts apart the days it saved, left to another member and did not save", async () => {
    const { held } = await open();
    api.answers = [200, 500];
    bookElsewhere(many[0]!);
    held.change(many.map((date) => ({ date, status: "available" as const, from: null })));
    expect(await save(held)).toBeNull();
    expect(held.saveProblem()).toBe(
      "Saved 199 days, but not the other 37. 1 day another member had changed was left as it is. Save again to retry.",
    );
    expect(unsaved(held)).toHaveLength(37);
  });

  it("shows the day as stored when only the answer was lost", async () => {
    const { held } = await open();
    api.answers = ["lost"];
    press(held, DAY, "booked");
    expect(await save(held)).toBeNull();
    expect(api.reads).toBe(2);
    expect(unsaved(held)).toEqual([]);
    expect(held.saveProblem()).toBeNull();
    expect(shown(held, DAY)).toBe("booked");
  });

  it("keeps an undone day unsaved until a read says what is stored", async () => {
    const { held } = await open();
    api.answers = ["lost"];
    api.readStatus = 500;
    press(held, DAY, "booked");
    await save(held);
    press(held, DAY, null);
    expect(unsaved(held)).toEqual([DAY]);
    await save(held);
    expect(storedDays(ORG)).toEqual({ [BOOKED]: "booked" });
    expect(unsaved(held)).toEqual([]);
  });

  it.each([
    ["was stored", "lost" as const, "booked"],
    ["was not", 500, null],
  ])("holds Discard until a read says whether the day %s", async (_what, answer, at) => {
    const { held } = await open();
    api.answers = [answer];
    api.readStatus = 500;
    press(held, DAY, "booked");
    await save(held);
    press(held, BOOKED, null);
    held.discard();
    await settle();
    expect(unsaved(held)).toEqual([DAY]);
    expect(held.saveProblem()).not.toBeNull();
    expect(held.problem()).not.toBeNull();
    press(held, OTHER_DAY, "tentative");
    api.readStatus = 200;
    held.refresh();
    await settle();
    expect(shown(held, DAY)).toBe(at);
    expect(shown(held, BOOKED)).toBe("booked");
    expect(unsaved(held)).toEqual([OTHER_DAY]);
  });

  it.each([
    [404, "This organisation has no listing any more."],
    [409, "The listing is awaiting confirmation."],
  ])("reads again after a %s, and says why", async (status, words) => {
    const { held } = await open();
    api.answers = [status];
    press(held, DAY, "available");
    await save(held);
    expect(api.reads).toBe(2);
    expect(held.saveProblem()).toContain(words);
  });

  it("says a 403 is no access, and does not read again", async () => {
    const { held } = await open();
    api.answers = [403];
    press(held, DAY, "available");
    await save(held);
    expect(held.saveProblem()).toContain("You don't have access to this organisation's calendar.");
    expect(api.reads).toBe(1);
    expect(unsaved(held)).toEqual([DAY]);
    held.discard();
    flush();
    expect(held.saveProblem()).toBeNull();
  });
});

describe("a session that has ended", () => {
  const ended: [string, () => Promise<Response>][] = [
    ["a 401", async () => new Response("{}", { status: 401 })],
    ["an expired session", () => Promise.reject(new AuthExpiredError())],
  ];
  it.each(ended)("signs in again, once, when %s answers the read", async (_what, refuse) => {
    await open(refuse);
    expect(redirectToLogin).toHaveBeenCalledTimes(1);
  });

  it.each(ended)("signs in again, once, when %s answers a save", async (_what, refuse) => {
    const { held } = await open((input, init) =>
      init?.method === "PATCH" ? refuse() : calendarFetch(input, init),
    );
    press(held, DAY, "available");
    await save(held);
    expect(redirectToLogin).toHaveBeenCalledTimes(1);
  });
});

describe("a read of the calendar", () => {
  it.each([
    [429, "Too many requests. Wait a minute, then try again."],
    [403, "You don't have access to this organisation's calendar."],
    [500, "Your calendar couldn't be read."],
  ])("that answers %s says so", async (status, words) => {
    api.readStatus = status;
    const { held } = await open();
    expect(held.problem()).toBe(words);
    expect(held.loading()).toBe(false);
  });

  it("does not undo a save that finished after it was sent", async () => {
    const { held } = await open();
    const slow = gate();
    api.holdRead = slow.shut;
    held.refresh();
    press(held, DAY, "available");
    await save(held);
    slow.open();
    await settle();
    expect(shown(held, DAY)).toBe("available");
    expect(unsaved(held)).toEqual([]);
  });

  it("keeps the unsaved days, but for one outside the calendar's new days", async () => {
    const { held } = await open();
    press(held, "2026-12-08", "available");
    press(held, DAY, "available");
    press(held, BOOKED, null);
    api.calendars.set(ORG, calendar({ [BOOKED]: "booked" }, { first: "2026-12-09" }));
    held.refresh();
    await settle();
    expect(unsaved(held)).toEqual([DAY, BOOKED]);
    expect(shown(held, BOOKED)).toBeNull();
  });
});
