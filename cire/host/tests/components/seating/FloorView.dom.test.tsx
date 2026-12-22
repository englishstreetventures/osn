import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FloorView from "../../../src/components/seating/FloorView";
import {
  byChair,
  readChart,
  type SeatingChartWire,
  type SeatingFeature,
  type SeatingGuest,
  type SeatingRoom,
  type SeatingTable,
} from "../../../src/lib/seating-api";

const RATIO: SeatingRoom = { ratio: "3:2", widthCm: null, lengthCm: null };

const table = (id: string, over: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  name: id,
  capacity: 4,
  sortOrder: 0,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
  ...over,
});

const guest = (id: string, firstName: string, over: Partial<SeatingGuest> = {}): SeatingGuest => ({
  id,
  firstName,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: "Table 1",
  seat: null,
  householdId: null,
  ...over,
});

const GUESTS = [
  guest("g_ada", "Ada", { seat: 0 }),
  guest("g_bo", "Bo", { seat: 1, rsvp: "declined" }),
  guest("g_cy", "Cy", { seat: 2, rsvp: null }),
  guest("g_eve", "Eve", { seat: 3, withdrawn: true }),
  guest("g_may", "May", { seat: null, rsvp: "maybe" }),
];

function guestsAt(guests: readonly SeatingGuest[]) {
  const at = new Map<string, SeatingGuest[]>();
  for (const g of guests) {
    if (!g.tableId) continue;
    at.set(g.tableId, [...(at.get(g.tableId) ?? []), g]);
  }
  for (const [key, list] of at) at.set(key, byChair(list));
  return at;
}

function stubResizeObserver(width: number) {
  class FixedWidthResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe() {
      this.callback(
        [{ contentRect: { width } } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", FixedWidthResizeObserver);
}

beforeEach(() => stubResizeObserver(900));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderFloor(
  opts: {
    tables?: SeatingTable[];
    guests?: SeatingGuest[];
    features?: SeatingFeature[];
    room?: SeatingRoom;
  } = {},
) {
  const [planKey, setPlanKey] = createSignal("e:p1");
  const utils = render(() => (
    <FloorView
      planKey={planKey()}
      planName="Plan 1"
      room={opts.room ?? RATIO}
      tables={opts.tables ?? [table("Table 1"), table("Table 2", { sortOrder: 1 })]}
      guestsAt={guestsAt(opts.guests ?? GUESTS)}
      features={opts.features ?? []}
    />
  ));
  return { ...utils, setPlanKey };
}

const floor = () => screen.getByRole("group", { name: "Floor plan, Plan 1" });
const tableNamed = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name},`) });
const chairs = (name: string) => [
  ...document.querySelectorAll<SVGGElement>(
    `[data-chairs="${tableNamed(name).dataset.table}"] > [data-seat] > [data-chair]`,
  ),
];
const HINT = "Choose a table to see who sits where.";

describe("FloorView", () => {
  it("draws nothing until its box has a width", () => {
    stubResizeObserver(0);
    renderFloor();
    expect(screen.queryByRole("group", { name: "Floor plan, Plan 1" })).toBeNull();
  });

  it("marks an empty chair and a no-reply chair apart", () => {
    renderFloor({ guests: [guest("g_cy", "Cy", { seat: 0, rsvp: null })] });
    const [taken, empty] = chairs("Table 1");
    expect(taken!.dataset.chair).toBe("none");
    expect(empty!.dataset.chair).toBe("empty");
    const paint = (g: SVGGElement) => g.querySelector("circle")!.getAttribute("class");
    expect(paint(taken!)).not.toBe(paint(empty!));
    expect(empty!.querySelector("circle")!.getAttribute("stroke-dasharray")).toBe("3 2.5");
    expect(taken!.querySelector("circle")!.getAttribute("stroke-dasharray")).toBeNull();
  });

  it("draws Ban for a withdrawn invitation, X for a decline, and no mark for a yes", () => {
    renderFloor();
    const marks = chairs("Table 1").map((g) => [
      g.dataset.chair,
      g.querySelector("[data-glyph]")?.getAttribute("data-glyph") ?? null,
    ]);
    expect(marks).toEqual([
      ["attending", null],
      ["declined", "x"],
      ["none", null],
      ["withdrawn", "ban"],
    ]);
  });

  it("names each table by kind, fill and replies, in table order, each a toggle", () => {
    renderFloor({
      tables: [
        table("Table 2", { sortOrder: 1 }),
        table("Table 1", { sortOrder: 0 }),
        table("Head", { sortOrder: 2, kind: "top", capacity: 3 }),
      ],
    });
    const buttons = within(floor()).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Table 2, round, 0 of 4 seated",
      "Table 1, round, 5 of 4 seated, 1 declined, 1 maybe, 1 no reply, 1 invite withdrawn",
      "Head, top table, 0 of 3 seated",
    ]);
    for (const b of buttons) {
      expect(b.getAttribute("tabindex")).toBe("0");
      expect(b.getAttribute("aria-pressed")).toBe("false");
    }
  });

  it("selects a table on click, Enter or Space, and clears it on Escape", () => {
    renderFloor();
    const one = tableNamed("Table 1");
    const two = tableNamed("Table 2");
    expect(screen.getByText(HINT)).toBeTruthy();

    fireEvent.click(one);
    flush();
    expect(one.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: "Table 1" })).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();

    fireEvent.keyDown(two, { key: "Enter" });
    flush();
    expect([one.getAttribute("aria-pressed"), two.getAttribute("aria-pressed")]).toEqual([
      "false",
      "true",
    ]);

    fireEvent.keyDown(two, { key: " " });
    flush();
    expect(two.getAttribute("aria-pressed")).toBe("false");

    fireEvent.keyDown(one, { key: " " });
    flush();
    expect(one.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(one, { key: "Escape" });
    flush();
    expect(one.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Table 1" })).toBeNull();
    expect(screen.getByText(HINT)).toBeTruthy();
  });

  it("shows first names on hover and selection, above every table, and the full chair list in words", () => {
    renderFloor();
    const one = tableNamed("Table 1");
    const names = () => document.querySelector(`[data-names="${one.dataset.table}"]`);
    expect(names()).toBeNull();
    fireEvent.pointerEnter(one);
    flush();
    expect(
      [...names()!.querySelectorAll("[data-name-label]")].map((label) => label.textContent),
    ).toEqual(["Ada", "Bo", "Cy", "Eve"]);
    const tables = document.querySelectorAll("[data-table]");
    expect(
      tables[tables.length - 1]!.compareDocumentPosition(names()!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(names()!.getAttribute("transform")).toBe(one.getAttribute("transform"));
    fireEvent.pointerLeave(one);
    flush();
    expect(names()).toBeNull();

    fireEvent.click(one);
    flush();
    const panel = document.querySelector<HTMLElement>("[data-floor-panel]")!;
    const rows = [...panel.querySelectorAll("li")].map((li) =>
      li.textContent!.replace(/\s+/g, " ").trim(),
    );
    expect(rows).toEqual([
      "Seat 1 Ada Alpha",
      "Seat 2 Bo Alpha Declined",
      "Seat 3 Cy Alpha No reply",
      "Seat 4 Eve Alpha Invite withdrawn",
      "May Alpha Maybe",
    ]);
    expect(within(panel).getByText("5 of 4 seated")).toBeTruthy();
    expect(within(panel).getByText("At the table, no chair yet")).toBeTruthy();
  });

  it("leaves out the no-chair heading when every guest at the table has a chair", () => {
    renderFloor({ guests: GUESTS.filter((g) => g.seat !== null) });
    fireEvent.click(tableNamed("Table 1"));
    flush();
    const panel = document.querySelector<HTMLElement>("[data-floor-panel]")!;
    expect(panel.querySelectorAll("li")).toHaveLength(4);
    expect(within(panel).queryByText("At the table, no chair yet")).toBeNull();
  });

  it("cuts a long first name to 16 characters beside its chair", () => {
    renderFloor({ guests: [guest("g_long", "Bartholomew-Maximilian", { seat: 0 })] });
    const one = tableNamed("Table 1");
    fireEvent.click(one);
    flush();
    expect(
      document.querySelector(`[data-names="${one.dataset.table}"] [data-name-label]`)!.textContent,
    ).toBe("Bartholomew-Max…");
  });

  it("clears the selection when the plan or event changes", () => {
    const { setPlanKey } = renderFloor();
    fireEvent.click(tableNamed("Table 1"));
    flush();
    expect(tableNamed("Table 1").getAttribute("aria-pressed")).toBe("true");
    setPlanKey("e:p2");
    flush();
    expect(tableNamed("Table 1").getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector("[data-floor-panel]")).toBeNull();
  });

  it("draws an old API's chart of round tables, every one placed where it fits", () => {
    const wire: SeatingChartWire = {
      event: { id: "e", name: "Reception" },
      tables: [
        { id: "t1", name: "Table 1", capacity: 4, sortOrder: 0 },
        { id: "t2", name: "Table 2", capacity: 6, sortOrder: 1 },
      ],
      guests: [],
    };
    const chart = readChart(wire);
    render(() => (
      <FloorView
        planKey="e:"
        planName="Plan 1"
        room={RATIO}
        tables={chart.tables}
        guestsAt={new Map()}
        features={chart.features}
      />
    ));
    const placed = within(floor())
      .getAllByRole("button")
      .map((b) => [b.getAttribute("aria-label"), b.getAttribute("transform")]);
    expect(placed.map(([label]) => label)).toEqual([
      "Table 1, round, 0 of 4 seated",
      "Table 2, round, 0 of 6 seated",
    ]);
    expect(new Set(placed.map(([, at]) => at)).size).toBe(2);
    expect(document.querySelector("[data-unplaced-line]")!.textContent).toBe(
      "2 tables are not placed yet: shown where they fit. List shows every table and who sits at it.",
    );
    expect(screen.getByText("3 : 2 room · not to scale")).toBeTruthy();
    expect(document.querySelector("[data-spacing-problems]")).toBeNull();
    expect(document.querySelector("[data-no-spot-line]")).toBeNull();
  });

  it("says one table not placed yet in the singular", () => {
    renderFloor({ tables: [table("Table 1"), table("Table 2", { xCm: 2000, yCm: 1200 })] });
    expect(document.querySelector("[data-unplaced-line]")!.textContent).toBe(
      "1 table is not placed yet: shown where it fits. List shows every table and who sits at it.",
    );
  });

  it("names features as pictures, and lists spacing problems, capped at twenty", async () => {
    const crowd = Array.from({ length: 23 }, (_, i) =>
      table(`T${i + 1}`, { sortOrder: i, xCm: 1400, yCm: 900 }),
    );
    renderFloor({
      tables: crowd,
      guests: [],
      features: [
        {
          id: "f1",
          kind: "dance",
          name: "Dance floor",
          xCm: 600,
          yCm: 600,
          rotation: 0,
          widthCm: 400,
          lengthCm: 400,
        },
      ],
    });
    expect(screen.getByRole("img", { name: "Dance floor" })).toBeTruthy();
    const problems = document.querySelector<HTMLElement>("[data-spacing-problems]")!;
    expect(within(problems).getByRole("heading").textContent).toBe("253 spacing problems");
    const lines = [...problems.querySelectorAll("li")].map((li) => li.textContent);
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe("T1 and T2: chairs collide");
    expect(lines[20]).toBe("and 233 more");

    cleanup();
    renderFloor({ tables: crowd.slice(0, 6), guests: [] });
    const fewer = document.querySelector<HTMLElement>("[data-spacing-problems]")!;
    expect(within(fewer).getByRole("heading").textContent).toBe("15 spacing problems");
    const listed = [...fewer.querySelectorAll("li")].map((li) => li.textContent);
    expect(listed).toHaveLength(15);
    expect(listed.filter((line) => line?.endsWith("more"))).toEqual([]);
  });

  it("says when a table has no clear spot", () => {
    renderFloor({
      room: { ratio: "3:2", widthCm: 400, lengthCm: 400 },
      tables: [table("Big", { capacity: 40 })],
      guests: [],
    });
    expect(document.querySelector("[data-no-spot-line]")!.textContent).toBe(
      "1 table has no clear spot: shown in the middle.",
    );
    expect(document.querySelector("[data-unplaced-line]")).toBeNull();

    cleanup();
    renderFloor({
      room: { ratio: "3:2", widthCm: 400, lengthCm: 400 },
      tables: [table("Big", { capacity: 40 }), table("Bigger", { capacity: 50, sortOrder: 1 })],
      guests: [],
    });
    expect(document.querySelector("[data-no-spot-line]")!.textContent).toBe(
      "2 tables have no clear spot: shown in the middle.",
    );
  });

  it("keys the chairs it shows", () => {
    renderFloor();
    const key = document.querySelector<HTMLElement>('[aria-label="Chair key"]')!;
    expect([...key.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Empty chair",
      "Attending",
      "No reply",
      "Declined",
      "Invite withdrawn",
    ]);
  });

  it("names a real room by its size", () => {
    renderFloor({ room: { ratio: "3:2", widthCm: 1250, lengthCm: 800 } });
    expect(screen.getByText("12.5 m × 8 m room")).toBeTruthy();
  });
});
