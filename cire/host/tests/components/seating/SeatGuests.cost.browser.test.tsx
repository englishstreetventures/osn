import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import FloorView from "../../../src/components/seating/FloorView";
import { createSeatFloor, type SeatFloor } from "../../../src/components/seating/seat-floor";
import { __resetEventsCache } from "../../../src/lib/events-store";
import { byChair, type SeatingChart, type SeatingGuest } from "../../../src/lib/seating-api";
import {
  centre,
  chairOf,
  chartWith,
  guest,
  lift,
  mouse,
  notSeatedRow,
  REAL,
  renderSeating,
  table,
  tableButton,
} from "../../test-support/seating-floor";

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  await commands.emulateMedia({ media: null, colorScheme: "no-preference" });
});

const aFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function guestsAt(guests: readonly SeatingGuest[]) {
  const at = new Map<string, SeatingGuest[]>();
  for (const g of guests) {
    if (!g.tableId) continue;
    at.set(g.tableId, [...(at.get(g.tableId) ?? []), g]);
  }
  for (const [key, list] of at) at.set(key, byChair(list));
  return at;
}

describe("Seat guests' cost per change in Chromium", () => {
  it("keeps every other Not seated row's node when one guest is seated", async () => {
    await page.viewport(1280, 1000);
    renderSeating(
      authFetch,
      chartWith({
        tables: [table("t1", { name: "Table 1", capacity: 6, xCm: 600, yCm: 500 })],
        guests: [
          ...["Ada", "Bo", "Cy"].map((name, i) =>
            guest(`g_a${i}`, name, { lastName: "Alpha", householdId: "h_a" }),
          ),
          ...["Di", "Ed"].map((name, i) =>
            guest(`g_b${i}`, name, { lastName: "Bravo", householdId: "h_b" }),
          ),
          guest("g_fay", "Fay", { lastName: "Foxtrot" }),
        ],
        households: [
          { id: "h_a", name: "Alpha" },
          { id: "h_b", name: "Bravo" },
        ],
      }),
    );
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    const others = ["Bo Alpha", "Cy Alpha", "Di Bravo", "Ed Bravo", "Fay Foxtrot"];
    const before = others.map(notSeatedRow);
    expect(before.every(Boolean)).toBe(true);

    tableButton("Table 1").focus();
    await userEvent.keyboard("{Enter}");
    chairOf("t1", 0).focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: /^Ada Alpha/ }));
    await screen.findByText(/^Seated Ada Alpha at Table 1, seat 1\./);
    await waitFor(() => expect(notSeatedRow("Ada Alpha")).toBeUndefined());

    const after = others.map(notSeatedRow);
    expect(after.map((row, i) => row === before[i])).toEqual(others.map(() => true));
  });

  it("re-reads a pick's look on the tables an aim reaches, not on every table and chair", async () => {
    await page.viewport(1280, 1000);
    const tables = Array.from({ length: 20 }, (_, i) =>
      table(`t${i}`, {
        name: `Table ${i + 1}`,
        sortOrder: i,
        xCm: 300 + (i % 5) * 550,
        yCm: 300 + Math.floor(i / 5) * 420,
      }),
    );
    const chart: SeatingChart = chartWith({
      tables,
      guests: [
        guest("g_cy", "Cy", { lastName: "Charlie", householdId: "h_c" }),
        guest("g_di", "Di", { lastName: "Charlie", householdId: "h_c" }),
      ],
      households: [{ id: "h_c", name: "Charlie" }],
    });
    const calls = { preview: 0, fitOf: 0, lit: 0, party: 0 };
    let floor: SeatFloor | undefined;
    render(() => {
      const [now] = createSignal(chart);
      const made = createSeatFloor({
        chart: now,
        controller: async () => null,
        loaded: () => null,
        version: () => 0,
        versionNow: () => 0,
        status: () => "",
        say: () => {},
        felt: () => {},
      });
      floor = made;
      const counted = new Proxy(made, {
        get(target, key: keyof SeatFloor) {
          if (key === "preview" || key === "fitOf" || key === "lit" || key === "party") {
            calls[key] += 1;
          }
          return target[key];
        },
      });
      return (
        <div class="bg-bg text-text @container/panel min-h-screen p-4">
          <FloorView
            planKey="e:p"
            planName="Plan 1"
            room={REAL}
            tables={tables}
            guestsAt={guestsAt(chart.guests)}
            features={[]}
            seating={{ floor: counted, chart }}
          />
        </div>
      );
    });
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    floor!.pick({ householdId: "h_c" });
    flush();
    await aFrame();
    expect(tableButton("Table 1").getAttribute("data-fits")).toBe("2");

    const aims: Array<typeof calls> = [];
    for (const id of ["t3", "t4", "t12"]) {
      calls.preview = calls.fitOf = calls.lit = calls.party = 0;
      floor!.aim({ tableId: id, seat: null });
      flush();
      await aFrame();
      expect(document.querySelectorAll(`[data-chairs="${id}"] > [data-preview]`)).toHaveLength(2);
      aims.push({ ...calls });
    }
    await commands.writeFile(
      ".vitest/attachments/seating/aim-look-calls.json",
      JSON.stringify({ tables: 20, chairs: 8, aims }, null, 2),
    );
    for (const aim of aims) {
      expect(aim.fitOf).toBe(0);
      expect(aim.preview + aim.lit + aim.party).toBeLessThanOrEqual(2 * 8);
    }
  });

  it("measures each table once per drag start at 100 tables of 10, and only chairs on screen", async () => {
    await page.viewport(1280, 900);
    const tables = Array.from({ length: 100 }, (_, i) =>
      table(`t${i}`, {
        name: `T${i + 1}`,
        capacity: 10,
        sortOrder: i,
        xCm: 250 + (i % 10) * 250,
        yCm: 250 + Math.floor(i / 10) * 250,
      }),
    );
    renderSeating(
      authFetch,
      chartWith({
        plans: [
          {
            id: "p1",
            name: "Plan 1",
            selected: true,
            room: { ratio: "3:2", widthCm: 2800, lengthCm: 2800 },
          },
        ],
        tables,
        guests: [guest("g_ada", "Ada")],
      }),
    );
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    await screen.findByRole("radiogroup", { name: "Floor mode" });
    const handle = notSeatedRow("Ada Alpha").querySelector("[data-drag-handle]")!;
    handle.scrollIntoView({ block: "center" });
    await aFrame();

    const shown = tables.filter((t) => {
      const r = tableButton(t.name).getBoundingClientRect();
      return r.bottom >= 0 && r.right >= 0 && r.top <= innerHeight && r.left <= innerWidth;
    });
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(tables.length);

    const read = Element.prototype.getBoundingClientRect;
    const counts = { tables: 0, chairs: 0 };
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.hasAttribute("data-table")) counts.tables += 1;
      else if (this.matches("[data-chairs] > [data-seat]")) counts.chairs += 1;
      return read.call(this);
    });
    const started = performance.now();
    await lift(handle);
    const took = performance.now() - started;
    spy.mockRestore();

    const target = chairOf(shown[0]!.id, 3);
    await mouse("mouseMoved", centre(target));
    await waitFor(() => expect(target.hasAttribute("data-preview")).toBe(true));
    await mouse("mouseReleased", { x: 2, y: 2 });

    await commands.writeFile(
      ".vitest/attachments/seating/chair-zones.json",
      JSON.stringify(
        { tables: 100, chairs: 10, onScreen: shown.length, reads: counts, dragStartMs: took },
        null,
        2,
      ),
    );
    expect(counts.tables).toBeLessThanOrEqual(2 * tables.length);
    expect(counts.chairs).toBe(10 * shown.length);
  });
});
