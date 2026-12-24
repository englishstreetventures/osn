import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  hasAnyHouseholdReply,
  hasHouseholdResponded,
  HOLD_MS,
  SWEEP_DURATION_MS,
  TICK_DELAY_MS,
  TICK_DRAW_END_MS,
  TICK_DURATION_MS,
} from "../../src/components/rsvp-responded";

const GLOBAL_CSS = readFileSync(join(import.meta.dirname, "../../src/styles/global.css"), "utf8");
const PAGE_CSS = readFileSync(join(import.meta.dirname, "../../src/styles/page.css"), "utf8");

describe("Respond confirmation timing", () => {
  it("holds the filled state until the tick has finished drawing", () => {
    expect(HOLD_MS).toBeGreaterThanOrEqual(TICK_DRAW_END_MS);
  });

  it("leaves a readable beat after the draw, not just a frame", () => {
    expect(HOLD_MS - TICK_DRAW_END_MS).toBeGreaterThanOrEqual(250);
  });

  it("starts the tick before the sweep-in has finished, so the two read as one gesture", () => {
    expect(TICK_DELAY_MS).toBeLessThan(SWEEP_DURATION_MS);
  });
});

describe("tick keyframe (page.css, timed by global.css)", () => {
  const shorthand = GLOBAL_CSS.match(/--animate-tick-draw:\s*([^;]+);/);

  it("defines the animation the tick's `animate-tick-draw` class resolves to", () => {
    expect(shorthand).not.toBeNull();
    expect(shorthand![1]).toContain("tick-draw");
  });

  it("states the duration this module claims it does", () => {
    const times = shorthand![1].match(/(\d+)ms/g);
    expect(times).not.toBeNull();
    expect(times![0]).toBe(`${TICK_DURATION_MS}ms`);
  });

  it("states the delay this module claims it does", () => {
    const times = shorthand![1].match(/(\d+)ms/g);
    expect(times![1]).toBe(`${TICK_DELAY_MS}ms`);
  });

  it("holds the undrawn state through the delay and the drawn state after", () => {
    expect(shorthand![1]).toContain("both");
  });

  it("draws the stroke by walking the dash offset to zero", () => {
    const keyframes = PAGE_CSS.match(/@keyframes\s+tick-draw\s*\{[\s\S]*?\n\}/);
    expect(keyframes).not.toBeNull();
    expect(keyframes![0]).toMatch(/from\s*\{[^}]*stroke-dashoffset:\s*20/);
    expect(keyframes![0]).toMatch(/to\s*\{[^}]*stroke-dashoffset:\s*0/);
  });

  it("actually clamps BOTH transitions and animations under reduced motion", () => {
    const reduced = GLOBAL_CSS.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*$/);
    expect(reduced).not.toBeNull();
    expect(reduced![0]).toMatch(/\*:not\(\.ui-modal\),/);
    expect(reduced![0]).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(reduced![0]).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });

  it("leaves the tick to the global reduced-motion clamp rather than opting out", () => {
    const reduced = GLOBAL_CSS.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*$/);
    expect(reduced).not.toBeNull();
    expect(reduced![0]).not.toContain("tick-draw");
    expect(PAGE_CSS).toContain("@keyframes tick-draw");
    expect(PAGE_CSS).not.toMatch(/@media\s*\(prefers-reduced-motion/);
  });
});

describe("hasHouseholdResponded", () => {
  const event = { id: "event-1" };

  it("is false when nobody in the household is invited to the event", () => {
    const members = [{ guestId: "guest-1", eventIds: ["event-2"] }];
    expect(hasHouseholdResponded(event, members, [])).toBe(false);
  });

  it("is true once every invited member has a row, regardless of status", () => {
    const members = [
      { guestId: "guest-1", eventIds: ["event-1"] },
      { guestId: "guest-2", eventIds: ["event-1"] },
    ];
    const rsvps = [
      { guestId: "guest-1", eventId: "event-1" },
      { guestId: "guest-2", eventId: "event-1" },
    ];
    expect(hasHouseholdResponded(event, members, rsvps)).toBe(true);
  });

  it("is false when only SOME invited members have a row", () => {
    const members = [
      { guestId: "guest-1", eventIds: ["event-1"] },
      { guestId: "guest-2", eventIds: ["event-1"] },
    ];
    const rsvps = [{ guestId: "guest-1", eventId: "event-1" }];
    expect(hasHouseholdResponded(event, members, rsvps)).toBe(false);
  });

  it("ignores a row for the right guest but the wrong event", () => {
    const members = [{ guestId: "guest-1", eventIds: ["event-1", "event-2"] }];
    const rsvps = [{ guestId: "guest-1", eventId: "event-2" }];
    expect(hasHouseholdResponded(event, members, rsvps)).toBe(false);
  });

  it("ignores a member who is not invited to this event, even with a row on it", () => {
    const members = [
      { guestId: "guest-1", eventIds: ["event-1"] },
      { guestId: "guest-2", eventIds: ["event-2"] },
    ];
    const rsvps = [
      { guestId: "guest-1", eventId: "event-1" },
      { guestId: "guest-2", eventId: "event-1" },
    ];
    expect(hasHouseholdResponded(event, members, rsvps)).toBe(true);
  });

  it("does not wait for a plus-one's reply", () => {
    const members = [
      { guestId: "guest-1", eventIds: ["event-1"], plusOneOf: null },
      { guestId: "guest-sam", eventIds: ["event-1"], plusOneOf: "guest-1" },
    ];
    expect(
      hasHouseholdResponded(event, members, [{ guestId: "guest-1", eventId: "event-1" }]),
    ).toBe(true);
  });

  it("is still false when only the plus-one has answered", () => {
    const members = [
      { guestId: "guest-1", eventIds: ["event-1"], plusOneOf: null },
      { guestId: "guest-sam", eventIds: ["event-1"], plusOneOf: "guest-1" },
    ];
    expect(
      hasHouseholdResponded(event, members, [{ guestId: "guest-sam", eventId: "event-1" }]),
    ).toBe(false);
  });
});

describe("hasAnyHouseholdReply", () => {
  const event = { id: "event-1" };
  const members = [
    { guestId: "guest-1", eventIds: ["event-1"], plusOneOf: null },
    { guestId: "guest-2", eventIds: ["event-1"], plusOneOf: null },
    { guestId: "guest-sam", eventIds: ["event-1"], plusOneOf: "guest-1" },
  ];

  it("is true once one invited member has a row, before the rest", () => {
    expect(hasAnyHouseholdReply(event, members, [{ guestId: "guest-2", eventId: "event-1" }])).toBe(
      true,
    );
  });

  it("does not count a plus-one's row alone", () => {
    expect(
      hasAnyHouseholdReply(event, members, [{ guestId: "guest-sam", eventId: "event-1" }]),
    ).toBe(false);
  });

  it("ignores a row on another event", () => {
    expect(hasAnyHouseholdReply(event, members, [{ guestId: "guest-1", eventId: "event-2" }])).toBe(
      false,
    );
  });

  it("ignores a stray row from a member not invited to the event", () => {
    const uninvited = [{ guestId: "guest-9", eventIds: ["event-2"], plusOneOf: null }];
    expect(
      hasAnyHouseholdReply(event, uninvited, [{ guestId: "guest-9", eventId: "event-1" }]),
    ).toBe(false);
  });
});
