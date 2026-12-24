import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetEventsCache } from "../../../src/lib/events-store";
import { refusalMessage, type SeatingChart } from "../../../src/lib/seating-api";
import { bestRun, leftoverWords, rankTables } from "../../../src/lib/seating-seats";
import {
  centre,
  chairOf,
  chartWith,
  guest,
  lift,
  mouse,
  notSeatedRow,
  previewSeats,
  renderSeating,
  seatWrites,
  table,
  tableButton,
} from "../../test-support/seating-floor";

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
});

const HALL: SeatingChart = chartWith({
  tables: [
    table("t1", { name: "Table 1", sortOrder: 0, capacity: 4, xCm: 500, yCm: 450 }),
    table("t2", { name: "Pair", sortOrder: 1, capacity: 2, xCm: 1300, yCm: 450 }),
    table("t3", { name: "Long", sortOrder: 2, capacity: 6, xCm: 2200, yCm: 450 }),
    table("t4", { name: "Full", sortOrder: 3, capacity: 2, xCm: 900, yCm: 1300 }),
  ],
  guests: [
    guest("g_ada", "Ada", { tableId: "t1", seat: 0 }),
    guest("g_bo", "Bo"),
    guest("g_cy", "Cy", { lastName: "Charlie", householdId: "h_c" }),
    guest("g_di", "Di", { lastName: "Charlie", householdId: "h_c" }),
    guest("g_ed", "Ed", { lastName: "Delta", householdId: "h_d" }),
    guest("g_flo", "Flo", { lastName: "Delta", householdId: "h_d" }),
    guest("g_gus", "Gus", { lastName: "Delta", householdId: "h_d" }),
    guest("g_eve", "Eve", { lastName: "Echo", tableId: "t3", seat: 1 }),
    guest("g_gil", "Gil", { lastName: "Golf", tableId: "t4", seat: 0 }),
    guest("g_hal", "Hal", { lastName: "Golf", tableId: "t4", seat: 1 }),
  ],
  households: [
    { id: "h_c", name: "Charlie" },
    { id: "h_d", name: "Delta" },
  ],
});

async function open(chart: SeatingChart = HALL) {
  await page.viewport(1280, 1000);
  const writes = renderSeating(authFetch, chart);
  await screen.findByRole("group", { name: "Floor plan, Plan 1" });
  await screen.findByRole("radiogroup", { name: "Floor mode" });
  return writes;
}

async function chairMenu(tableName: string, tableId: string, seat: number) {
  tableButton(tableName).focus();
  await userEvent.keyboard("{Enter}");
  chairOf(tableId, seat).focus();
  await userEvent.keyboard("{Enter}");
  return screen.findByRole("dialog");
}

const status = () => document.querySelector('[data-seating-part="status"]')!.textContent ?? "";
const offer = () => document.querySelector<HTMLElement>("[data-aside-offer]");
const banner = () => document.querySelector<HTMLElement>("[data-pick-banner]");

async function seatCyAtLong() {
  const menu = await chairMenu("Long", "t3", 0);
  await userEvent.click(within(menu).getByRole("button", { name: /^Cy Charlie/ }));
  await waitFor(() => expect(offer()).not.toBeNull());
}

describe("Seat guests' chair menu in Chromium", () => {
  it("replaces a seated guest after the confirm, in one batch, and writes nothing on Cancel", async () => {
    const writes = await open();
    let menu = await chairMenu("Table 1", "t1", 0);
    await userEvent.click(within(menu).getByRole("button", { name: "Replace with…" }));
    await userEvent.click(await within(menu).findByRole("button", { name: /^Bo Alpha/ }));
    await waitFor(() => expect(within(menu).getByText("Replace Ada Alpha?")).toBeTruthy());
    await userEvent.click(within(menu).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(seatWrites(writes)).toEqual([]);

    menu = await chairMenu("Table 1", "t1", 0);
    await userEvent.click(within(menu).getByRole("button", { name: "Replace with…" }));
    await userEvent.click(await within(menu).findByRole("button", { name: /^Bo Alpha/ }));
    await userEvent.click(await within(menu).findByRole("button", { name: "Replace" }));
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_bo@t1#0,g_ada@null#null"]));
    await waitFor(() => expect(notSeatedRow("Ada Alpha")).toBeDefined());
    expect(notSeatedRow("Bo Alpha")).toBeUndefined();
  });

  it("takes a guest off their seat in one write", async () => {
    const writes = await open();
    const menu = await chairMenu("Table 1", "t1", 0);
    await userEvent.click(within(menu).getByRole("button", { name: "Take off seat" }));
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_ada@null#-"]));
    await waitFor(() => expect(notSeatedRow("Ada Alpha")).toBeDefined());
    expect(chairOf("t1", 0).getAttribute("aria-label")).toMatch(/empty/i);
  });

  it("asks before a guest dropped on a taken chair takes it, and writes nothing on Cancel", async () => {
    const writes = await open();
    tableButton("Table 1").focus();
    await userEvent.keyboard("{Enter}");
    const handle = notSeatedRow("Bo Alpha").querySelector("[data-drag-handle]")!;
    await lift(handle);
    const chair = chairOf("t1", 0);
    await mouse("mouseMoved", centre(chair));
    await mouse("mouseReleased", centre(chair));
    const confirm = await screen.findByText("Replace Ada Alpha?");
    const dialog = confirm.closest<HTMLElement>("[role='dialog'], dialog")!;
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Replace Ada Alpha?")).toBeNull());
    expect(seatWrites(writes)).toEqual([]);
    expect(notSeatedRow("Bo Alpha")).toBeDefined();
  });
});

describe("Seat guests' aside offer in Chromium", () => {
  it("previews its chairs on hover and focus, and goes on Undo, Redo, Escape, its ✕ and another change", async () => {
    const writes = await open();
    await seatCyAtLong();
    const button = within(offer()!).getByRole("button", { name: "Seat Di beside Cy" });
    expect(previewSeats("t3")).toEqual([]);
    await userEvent.hover(button);
    await waitFor(() => expect(previewSeats("t3")).toHaveLength(1));
    await userEvent.unhover(button);
    await waitFor(() => expect(previewSeats("t3")).toEqual([]));
    button.focus();
    await waitFor(() => expect(previewSeats("t3")).toHaveLength(1));
    button.blur();
    await waitFor(() => expect(previewSeats("t3")).toEqual([]));

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(offer()).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Redo" }));
    await waitFor(() => expect(notSeatedRow("Cy Charlie")).toBeUndefined());
    expect(offer()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(notSeatedRow("Cy Charlie")).toBeDefined());
    await seatCyAtLong();
    within(offer()!).getByRole("button", { name: "Seat Di beside Cy" }).focus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(offer()).toBeNull());

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(notSeatedRow("Cy Charlie")).toBeDefined());
    await seatCyAtLong();
    await userEvent.click(
      within(offer()!).getByRole("button", { name: "Dismiss: seat Di beside Cy" }),
    );
    await waitFor(() => expect(offer()).toBeNull());

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(notSeatedRow("Cy Charlie")).toBeDefined());
    await seatCyAtLong();
    const before = seatWrites(writes).length;
    const menu = await chairMenu("Pair", "t2", 0);
    await userEvent.click(within(menu).getByRole("button", { name: /^Bo Alpha/ }));
    await waitFor(() => expect(seatWrites(writes)).toHaveLength(before + 1));
    expect(offer()).toBeNull();
  });
});

describe("Seat guests' household pick in Chromium", () => {
  const pickCharlie = () =>
    userEvent.click(screen.getByRole("button", { name: "Seat 2 together: Charlie" }));

  it("seats a household pressed onto a table's top on that table's best run", async () => {
    const writes = await open();
    await pickCharlie();
    await waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(tableButton("Long"));
    const long = HALL.tables.find((t) => t.id === "t3")!;
    const [first, second] = bestRun(long, HALL, 2)!.seats;
    await waitFor(() => expect(seatWrites(writes)).toEqual([`g_cy@t3#${first},g_di@t3#${second}`]));
    await waitFor(() => expect(banner()).toBeNull());
  });

  it("seats a household on the Suggested table pressed in the banner", async () => {
    const writes = await open();
    await pickCharlie();
    const pills = await waitFor(() => {
      const found = within(banner()!).getAllByRole("button", { name: /fits|apart/ });
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    const choice = rankTables(HALL, "h_c")[0]!;
    expect(pills[0]!.textContent).toContain(choice.table.name);
    await userEvent.click(pills[0]!);
    await waitFor(() =>
      expect(seatWrites(writes)).toEqual([
        choice.seats
          .map((seat, i) => `${["g_cy", "g_di"][i]}@${choice.table.id}#${seat}`)
          .join(","),
      ]),
    );
    await waitFor(() => expect(banner()).toBeNull());
  });

  it("seats what fits of a household too big for the table, says who is left, and keeps the pick", async () => {
    const writes = await open();
    await userEvent.click(screen.getByRole("button", { name: "Seat 3 together: Delta" }));
    await waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(tableButton("Pair"));
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_ed@t2#0,g_flo@t2#1"]));
    await waitFor(() => expect(status().trim().endsWith(leftoverWords(1))).toBe(true));
    expect(banner()).not.toBeNull();
    expect(within(banner()!).getByText("Delta")).toBeTruthy();
  });

  it("refuses a household pressed onto a full table, with the full-table words and no write", async () => {
    const writes = await open();
    await pickCharlie();
    await waitFor(() => expect(banner()).not.toBeNull());
    await userEvent.click(tableButton("Full"));
    await waitFor(() =>
      expect(status()).toContain(refusalMessage("table_full", "Cy Charlie and Di Charlie", "Full")),
    );
    expect(seatWrites(writes)).toEqual([]);
    expect(banner()).not.toBeNull();
  });
});
