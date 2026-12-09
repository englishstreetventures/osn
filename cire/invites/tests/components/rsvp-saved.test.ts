import { describe, expect, it } from "vitest";

import { SAVED_DWELL_MIN_MS, SAVED_DWELL_MS, savedDwellMs } from "../../src/components/rsvp-saved";

describe("RSVP sheet dwell", () => {
  it("holds the spoken confirmation long enough to be announced", () => {
    expect(SAVED_DWELL_MIN_MS).toBeGreaterThanOrEqual(500);
  });

  it("keeps the floor under the budget, so the budget is genuinely the maximum", () => {
    expect(SAVED_DWELL_MIN_MS).toBeLessThanOrEqual(SAVED_DWELL_MS);
  });
});

describe("savedDwellMs", () => {
  it("spends the whole budget when the reply was instant", () => {
    expect(savedDwellMs(0)).toBe(SAVED_DWELL_MS);
  });

  it("deducts the wait already spent rather than adding to it", () => {
    const requestMs = Math.floor((SAVED_DWELL_MS - SAVED_DWELL_MIN_MS) / 2);
    expect(savedDwellMs(requestMs)).toBe(SAVED_DWELL_MS - requestMs);
    expect(requestMs + savedDwellMs(requestMs)).toBe(SAVED_DWELL_MS);
  });

  it("never drops below the floor, however slow the reply was", () => {
    expect(savedDwellMs(SAVED_DWELL_MS)).toBe(SAVED_DWELL_MIN_MS);
    expect(savedDwellMs(10_000)).toBe(SAVED_DWELL_MIN_MS);
  });

  it("never exceeds the budget, so the fake-timer advance in every other test still lands the close", () => {
    const knee = SAVED_DWELL_MS - SAVED_DWELL_MIN_MS;
    for (const requestMs of [
      -SAVED_DWELL_MS,
      -1,
      0,
      1,
      knee - 1,
      knee,
      knee + 1,
      SAVED_DWELL_MS,
      SAVED_DWELL_MS * 10,
    ]) {
      expect(savedDwellMs(requestMs)).toBeLessThanOrEqual(SAVED_DWELL_MS);
      expect(savedDwellMs(requestMs)).toBeGreaterThanOrEqual(SAVED_DWELL_MIN_MS);
    }
  });

  it("puts the knee where the two constants say it is", () => {
    const knee = SAVED_DWELL_MS - SAVED_DWELL_MIN_MS;
    expect(savedDwellMs(knee)).toBe(SAVED_DWELL_MIN_MS);
    expect(savedDwellMs(knee - 1)).toBe(SAVED_DWELL_MIN_MS + 1);
    expect(knee - 1 + savedDwellMs(knee - 1)).toBe(SAVED_DWELL_MS);
    expect(knee + 1 + savedDwellMs(knee + 1)).toBeGreaterThan(SAVED_DWELL_MS);
  });

  it("falls back to the floor on a non-finite measurement", () => {
    expect(savedDwellMs(Number.NaN)).toBe(SAVED_DWELL_MIN_MS);
  });
});
