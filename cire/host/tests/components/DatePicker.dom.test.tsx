import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import DatePicker from "../../src/components/DatePicker";

describe("DatePicker", () => {
  afterEach(cleanup);

  it("shows a placeholder trigger when unset and opens the grid on click", async () => {
    render(() => <DatePicker label="Wedding date" value={null} onChange={() => {}} />);
    const trigger = screen.getByLabelText(/Wedding date, no date set/);
    expect(trigger.textContent).toContain("Pick a date");

    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
  });

  it("surfaces the current date on the trigger when set", () => {
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    expect(screen.getByText(/20 March 2027/)).toBeTruthy();
  });

  it("emits YYYY-MM-DD when a day cell is clicked", async () => {
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={onChange} />);

    fireEvent.click(screen.getByText(/20 March 2027/));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());

    fireEvent.click(screen.getByRole("gridcell", { name: /25 March 2027/ }));
    expect(onChange).toHaveBeenCalledWith("2027-03-25");
  });

  it("tells assistive tech which day is the set date, and that no other is", async () => {
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/20 March 2027/));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());

    const selected = (name: RegExp) =>
      screen.getByRole("gridcell", { name }).getAttribute("aria-selected");
    expect([selected(/\b20 March 2027/), selected(/\b21 March 2027/)]).toEqual(["true", "false"]);
  });

  it("tells assistive tech that no day is set while the date is unset", async () => {
    render(() => <DatePicker label="Wedding date" value={null} onChange={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Wedding date, no date set/));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());

    const set = screen
      .getAllByRole("gridcell")
      .filter((day) => day.getAttribute("aria-selected") !== "false");
    expect(set).toEqual([]);
  });

  it("puts one day in the tab order, the focused one, and leaves the grid itself out", async () => {
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/20 March 2027/));
    const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
    await waitFor(() => expect(document.activeElement).toBe(day));

    const tabbable = screen.getAllByRole("gridcell").filter((cell) => cell.tabIndex >= 0);
    expect(tabbable).toEqual([day]);
    expect(screen.getByRole("grid").tabIndex).toBeLessThan(0);
  });

  it("opens on the set day, with focus on it, after the value changed while closed", async () => {
    const [value, setValue] = createSignal<string | null>("2027-03-20");
    render(() => <DatePicker label="Wedding date" value={value()} onChange={() => {}} />);
    setValue("2027-06-14");
    fireEvent.click(await screen.findByText(/14 June 2027/));

    const day = await screen.findByRole("gridcell", { name: /\b14 June 2027/ });
    await waitFor(() => expect(document.activeElement).toBe(day));
  });

  it("navigates days with the arrow keys and selects with Enter", async () => {
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={onChange} />);

    fireEvent.click(screen.getByText(/20 March 2027/));
    const grid = await waitFor(() => screen.getByRole("grid"));

    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("2027-03-28");
  });

  it("moves across a month boundary with the arrow keys", async () => {
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-31" onChange={onChange} />);

    fireEvent.click(screen.getByText(/31 March 2027/));
    const grid = await waitFor(() => screen.getByRole("grid"));
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("2027-04-01");
  });

  it("pages to the next month with the header button", async () => {
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={onChange} />);

    fireEvent.click(screen.getByText(/20 March 2027/));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("Next month"));

    await waitFor(() =>
      expect(screen.getByRole("gridcell", { name: /\b5 April 2027/ })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("gridcell", { name: /\b5 April 2027/ }));
    expect(onChange).toHaveBeenCalledWith("2027-04-05");
  });

  it("pages a month with PageDown and PageUp, keeping focus on the same day, cut to the month", async () => {
    render(() => <DatePicker label="Wedding date" value="2027-01-31" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/31 January 2027/));
    const grid = await waitFor(() => screen.getByRole("grid"));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("gridcell", { name: /\b31 January 2027/ }),
      ),
    );
    const tabbable = () =>
      [...grid.querySelectorAll<HTMLElement>('[role="gridcell"][tabindex="0"]')].map((cell) =>
        cell.getAttribute("aria-label"),
      );

    fireEvent.keyDown(grid, { key: "PageDown" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("gridcell", { name: /\b28 February 2027/ }),
      ),
    );
    expect(grid.getAttribute("aria-label")).toBe("February 2027");
    expect(tabbable()).toEqual(["Sunday 28 February 2027"]);

    fireEvent.keyDown(grid, { key: "PageUp" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("gridcell", { name: /\b28 January 2027/ }),
      ),
    );
    expect(tabbable()).toEqual(["Thursday 28 January 2027"]);
  });

  it.each([
    ["2027-03-31", "30 April 2027"],
    ["2027-12-31", "31 January 2028"],
    ["2028-01-31", "29 February 2028"],
  ])("pages from %s to %s, the last day the month has", async (value, next) => {
    render(() => <DatePicker label="Wedding date" value={value} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Wedding date/ }));
    fireEvent.keyDown(await screen.findByRole("grid"), { key: "PageDown" });
    const cell = await screen.findByRole("gridcell", { name: new RegExp(`\\b${next}$`) });
    await waitFor(() => expect(document.activeElement).toBe(cell));
  });

  it.each([
    ["Home", "Sunday 14 March 2027"],
    ["End", "Saturday 20 March 2027"],
  ])("goes to the end of the week with %s", async (key, name) => {
    render(() => <DatePicker label="Wedding date" value="2027-03-17" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/17 March 2027/));
    fireEvent.keyDown(await screen.findByRole("grid"), { key });
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(name));
  });

  it("marks today, and draws the days of the months beside it muted", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2027-03-09T08:00:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/20 March 2027/));
    const grid = await screen.findByRole("grid");
    const marked = [...grid.querySelectorAll('[aria-current="date"]')];
    expect(marked.map((cell) => cell.getAttribute("aria-label"))).toEqual(["Tuesday 9 March 2027"]);
    const look = (name: string) => screen.getByRole("gridcell", { name }).className;
    expect(look("Sunday 28 February 2027")).toBe(look("Thursday 1 April 2027"));
    expect(look("Sunday 28 February 2027")).not.toBe(look("Monday 1 March 2027"));
    expect(screen.getAllByRole("gridcell")[0]!.getAttribute("aria-label")).toBe(
      "Sunday 28 February 2027",
    );
  });

  it("marks the day it is when the calendar opens, on a page left open past midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2027-03-09T23:00:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    vi.setSystemTime(isoToEpochMilliseconds("2027-03-10T01:00:00"));
    fireEvent.click(screen.getByText(/20 March 2027/));
    const grid = await screen.findByRole("grid");
    const marked = [...grid.querySelectorAll('[aria-current="date"]')];
    expect(marked.map((cell) => cell.getAttribute("aria-label"))).toEqual([
      "Wednesday 10 March 2027",
    ]);
  });

  it("moves the grid's day to the next month with the header button, and leaves focus on it", async () => {
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
    fireEvent.click(screen.getByText(/20 March 2027/));
    const grid = await waitFor(() => screen.getByRole("grid"));
    const next = screen.getByLabelText("Next month");

    next.focus();
    fireEvent.click(next);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();

    expect(document.activeElement).toBe(next);
    expect(
      [...grid.querySelectorAll('[role="gridcell"][tabindex="0"]')].map((cell) =>
        cell.getAttribute("aria-label"),
      ),
    ).toEqual(["Tuesday 20 April 2027"]);
  });

  it("emits null and closes when 'Clear date' is clicked", async () => {
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={onChange} />);

    fireEvent.click(screen.getByText(/20 March 2027/));
    const clear = await waitFor(() => screen.getByText("Clear date"));
    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledWith(null);
    await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
  });

  it("emits today's date when 'Today' is clicked", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2027-03-09T08:00:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const onChange = vi.fn();
    render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={onChange} />);

    fireEvent.click(screen.getByText(/20 March 2027/));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Today" })));
    expect(onChange).toHaveBeenCalledWith("2027-03-09");
  });

  it("has no 'Clear date' control when unset", async () => {
    render(() => <DatePicker label="Wedding date" value={null} onChange={() => {}} />);
    fireEvent.click(screen.getByLabelText(/Wedding date, no date set/));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    expect(screen.queryByText("Clear date")).toBeNull();
  });

  it("renders read-only (no popover) for a co-host", () => {
    render(() => (
      <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} readOnly />
    ));
    const fixed = screen.getByRole("textbox", { name: "Wedding date" }) as HTMLInputElement;
    expect([fixed.value, fixed.readOnly]).toEqual(["Saturday 20 March 2027", true]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("read-only shows a placeholder when the date is unset", () => {
    render(() => <DatePicker label="Wedding date" value={null} onChange={() => {}} readOnly />);
    const fixed = screen.getByRole("textbox", { name: "Wedding date" }) as HTMLInputElement;
    expect([fixed.value, fixed.placeholder]).toEqual(["", "No date set"]);
  });

  it("reflects an external value change on the trigger", async () => {
    const [value, setValue] = createSignal<string | null>("2027-03-20");
    render(() => <DatePicker label="Wedding date" value={value()} onChange={() => {}} />);
    expect(screen.getByText(/20 March 2027/)).toBeTruthy();

    setValue("2027-06-14");
    await waitFor(() => expect(screen.getByText(/14 June 2027/)).toBeTruthy());
  });
});
