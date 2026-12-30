import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MonthField from "../../src/components/MonthField";

const HINT = "Leave this as not decided if you haven't chosen yet.";

const month = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Month" });
const year = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Year" });
const pick = (select: HTMLSelectElement, value: string) =>
  fireEvent.change(select, { target: { value } });
const words = (select: HTMLSelectElement) =>
  [...select.options].filter((option) => option.value !== "").map((option) => option.text);
const marked = (select: HTMLSelectElement) =>
  [...select.options].filter((option) => option.selected).map((option) => option.value);

function draw(
  first: string | null,
  props: { readOnly?: boolean; disabled?: boolean; saved?: string | null } = {},
) {
  const reported = vi.fn();
  const [value, setValue] = createSignal(first);
  render(() => (
    <MonthField
      label="Wedding month"
      value={value()}
      onChange={(next) => {
        reported(next);
        setValue(next);
      }}
      hint={HINT}
      {...props}
    />
  ));
  const arrive = (next: string | null) => {
    setValue(next);
    flush();
  };
  return { reported, setValue: arrive };
}

describe("MonthField", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-22T09:00:00"));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("gives a month chosen with no year the year of its next occurrence", () => {
    const { reported } = draw(null);
    pick(month(), "06");
    expect(reported.mock.calls).toEqual([["2027-06"]]);
    expect([month().value, year().value]).toEqual(["06", "2027"]);
  });

  it("counts the month it is now as its own next occurrence", () => {
    const { reported } = draw(null);
    pick(month(), "12");
    expect(reported.mock.calls).toEqual([["2026-12"]]);
  });

  it("gives the month just gone next year's", () => {
    const { reported } = draw(null);
    pick(month(), "11");
    expect(reported.mock.calls).toEqual([["2027-11"]]);
  });

  it("changes the year under the same month, and the month under the same year", () => {
    const { reported } = draw("2027-06");
    pick(year(), "2028");
    pick(month(), "09");
    expect(reported.mock.calls).toEqual([["2028-06"], ["2028-09"]]);
  });

  it("holds the year disabled and empty until there is a month", () => {
    draw(null);
    expect(month().selectedOptions[0]?.text).toBe("Not decided");
    expect(month()).toBeEnabled();
    expect(year()).toBeDisabled();
    expect(year().value).toBe("");
    pick(month(), "06");
    expect(year()).toBeEnabled();
    expect([...year().options].map((option) => option.value)).not.toContain("");
  });

  it("reports null for not decided, and empties the year", () => {
    const { reported } = draw("2028-06");
    pick(month(), "");
    expect(reported.mock.calls).toEqual([[null]]);
    expect(year()).toBeDisabled();
    expect(year().value).toBe("");
  });

  it("gives a month chosen again the year it last showed", () => {
    const { reported } = draw("2027-06");
    pick(year(), "2028");
    pick(month(), "");
    pick(month(), "03");
    expect(reported.mock.calls.at(-1)).toEqual(["2028-03"]);
    expect(year().value).toBe("2028");
  });

  it("shows a stored month and year that arrive after the first draw", () => {
    const { setValue } = draw(null);
    setValue("2099-06");
    expect(marked(month())).toEqual(["06"]);
    expect(marked(year())).toEqual(["2099"]);
  });

  it("offers this year to ten ahead, and a stored year outside them in its place", () => {
    const { setValue } = draw("2027-06");
    const run = Array.from({ length: 11 }, (_, i) => String(2026 + i));
    expect(words(year())).toEqual(run);
    setValue("2099-06");
    expect(words(year())).toEqual([...run, "2099"]);
    cleanup();
    draw("2024-03");
    expect(words(year())).toEqual(["2024", ...run]);
  });

  it("keeps a stored year on offer after another is chosen, so it can be taken back", () => {
    const { reported } = draw("2099-06");
    pick(year(), "2027");
    pick(year(), "2099");
    expect(reported.mock.calls).toEqual([["2027-06"], ["2099-06"]]);
  });

  it("offers no month that has passed in the year chosen", () => {
    const { reported } = draw("2026-12");
    expect(words(month())).toEqual(["December"]);
    pick(year(), "2027");
    expect(reported.mock.calls).toEqual([["2027-12"]]);
    expect(words(month())).toHaveLength(12);
  });

  it("moves to the next month on offer when the year chosen puts the month in the past", () => {
    vi.setSystemTime(isoToEpochMilliseconds("2026-09-05T09:00:00"));
    const { reported } = draw("2027-06");
    pick(year(), "2026");
    expect(reported.mock.calls).toEqual([["2026-09"]]);
    expect([month().value, year().value]).toEqual(["09", "2026"]);
    expect(words(month())).toEqual(["September", "October", "November", "December"]);
  });

  it("keeps the saved month on offer after it has passed, and no other of its year", () => {
    const { reported } = draw("2024-03", { saved: "2024-03" });
    expect(words(month())).toEqual(["March"]);
    pick(year(), "2027");
    expect(words(month())).toHaveLength(12);
    pick(month(), "06");
    pick(year(), "2024");
    expect(reported.mock.calls.at(-1)).toEqual(["2024-03"]);
    expect([month().value, year().value]).toEqual(["03", "2024"]);
  });

  it("gives a month chosen again its next occurrence when the year last shown would put it in the past", () => {
    const { reported } = draw("2026-12", { saved: "2026-12" });
    pick(month(), "");
    expect(words(month())).toHaveLength(12);
    pick(month(), "03");
    expect(reported.mock.calls.at(-1)).toEqual(["2027-03"]);
  });

  it("names the pair, both selects and the twelve months to a screen reader", () => {
    draw("2027-06");
    const pair = within(screen.getByRole("group", { name: "Wedding month" }));
    expect(pair.getAllByRole("combobox")).toEqual([month(), year()]);
    expect(month()).toHaveAccessibleDescription(HINT);
    expect(words(month())).toEqual([
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ]);
  });

  it("disables both while it is disabled, and still shows the month", () => {
    draw("2027-06", { disabled: true });
    expect(month()).toBeDisabled();
    expect(year()).toBeDisabled();
    expect([month().value, year().value]).toEqual(["06", "2027"]);
  });

  it("draws the month as text when it is read-only, with no hint on choosing", () => {
    const { setValue } = draw("2027-06", { readOnly: true });
    const text = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Wedding month" });
    expect([text().value, text().readOnly]).toEqual(["June 2027", true]);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(HINT)).toBeNull();
    setValue(null);
    expect(text().value).toBe("Not decided");
  });
});
