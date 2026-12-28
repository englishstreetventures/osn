import { describe, it, expect } from "bun:test";

import { eventsByStart } from "../../src/lib/event-order";
import type { EventOrderKey } from "../../src/lib/event-order";

const ev = (id: string, startAt: string, sortOrder = 0): EventOrderKey => ({
  id,
  startAt,
  sortOrder,
});

const idsOf = (events: EventOrderKey[]) => eventsByStart(events).map((e) => e.id);

describe("eventsByStart", () => {
  it("orders by the day and clock time as written, whatever offset follows", () => {
    const morning = ev("b", "2026-11-25T09:00:00-13:00");
    const evening = ev("a", "2026-11-25T21:00:00+11:00");
    expect(idsOf([evening, morning])).toEqual(["b", "a"]);
  });

  it("sorts a start that names no time after every one that does", () => {
    const valid = ev("valid", "2026-10-31T10:00:00+11:00", 2);
    const broken = ev("broken", "not-a-date", 1);
    expect(idsOf([broken, valid])).toEqual(["valid", "broken"]);
    expect(idsOf([valid, broken])).toEqual(["valid", "broken"]);
  });

  it("places a date alone first in its day, and a time with no offset by its clock", () => {
    const dateAlone = ev("date", "2026-11-14");
    const noOffset = ev("bare", "2026-11-14T15:00");
    const later = ev("later", "2026-11-14T18:00:00+11:00");
    expect(idsOf([noOffset, later, dateAlone])).toEqual(["date", "bare", "later"]);
  });

  it("falls back to sortOrder on equal clock times", () => {
    const a = ev("a", "2026-10-31T10:00:00+11:00", 2);
    const b = ev("b", "2026-10-31T10:00:00Z", 1);
    expect(idsOf([a, b])).toEqual(["b", "a"]);
  });

  it("falls back to id on equal clock time + sortOrder (deterministic)", () => {
    const a = ev("evt_a", "2026-10-31T10:00:00+11:00", 1);
    const b = ev("evt_b", "2026-10-31T10:00:00+11:00", 1);
    expect(idsOf([b, a])).toEqual(["evt_a", "evt_b"]);
    expect(idsOf([a, b])).toEqual(["evt_a", "evt_b"]);
  });

  it("gives back the rows it was given, and leaves their array alone", () => {
    const rows = [ev("b", "2026-11-15T10:00:00Z"), ev("a", "2026-11-14T10:00:00Z")];
    expect(eventsByStart(rows)[0]).toBe(rows[1]!);
    expect(rows.map((e) => e.id)).toEqual(["b", "a"]);
  });
});
