import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AvailabilityCalendar, {
  type AvailabilityChange,
  type AvailabilityPaint,
} from "../src/availability-calendar";
import type { AvailabilityStatus } from "../src/availability-mark";

const FIRST = "2026-12-07";
const LAST = "2029-12-08";
const DAYS = new Map<string, AvailabilityStatus>([
  ["2026-12-12", "booked"],
  ["2026-12-19", "available"],
]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds("2026-12-08T09:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function draw(status: AvailabilityPaint["status"]) {
  const onChange = vi.fn<(changes: AvailabilityChange[]) => void>();
  render(() => (
    <AvailabilityCalendar
      label="Your days"
      days={DAYS}
      first={FIRST}
      last={LAST}
      paint={{ status, unsaved: new Set(), onChange }}
    />
  ));
  return onChange;
}

const day = (words: string) => screen.getByRole("gridcell", { name: new RegExp(`\\b${words}`) });
const heading = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}:`) });

describe("what a press on the calendar changes", () => {
  it("gives a heading's changes what each day showed, and a day's own press nothing of it", () => {
    const marking = draw("available");
    fireEvent.click(heading("Saturdays"));
    fireEvent.click(day("12 December 2026"));
    expect(marking.mock.calls).toEqual([
      [[{ date: "2026-12-26", status: "available", from: null }]],
      [[{ date: "2026-12-12", status: "available" }]],
    ]);
  });

  it("gives a heading that clears the marks it clears", () => {
    const clearing = draw(null);
    fireEvent.click(heading("Saturdays"));
    expect(clearing.mock.calls).toEqual([
      [
        [
          { date: "2026-12-12", status: null, from: "booked" },
          { date: "2026-12-19", status: null, from: "available" },
        ],
      ],
    ]);
  });

  it("changes nothing on a day before the first, pressed itself or under its heading", () => {
    const marking = draw("available");
    const passed = day("6 December 2026");
    expect(passed).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(passed);
    expect(marking).not.toHaveBeenCalled();
    fireEvent.click(heading("Sundays"));
    expect(marking.mock.calls[0]![0].map((change) => change.date)).toEqual([
      "2026-12-13",
      "2026-12-20",
      "2026-12-27",
    ]);
  });
});

describe("the weekday headings by keyboard", () => {
  it("moves back with the arrow and Home, and stops at the first", () => {
    draw("available");
    heading("Sundays").focus();
    fireEvent.keyDown(heading("Sundays"), { key: "End" });
    expect(heading("Saturdays")).toHaveFocus();
    fireEvent.keyDown(heading("Saturdays"), { key: "ArrowLeft" });
    expect(heading("Fridays")).toHaveFocus();
    fireEvent.keyDown(heading("Fridays"), { key: "Home" });
    expect(heading("Sundays")).toHaveFocus();
    fireEvent.keyDown(heading("Sundays"), { key: "ArrowLeft" });
    expect(heading("Sundays")).toHaveFocus();
  });
});
