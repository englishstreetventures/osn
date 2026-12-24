import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch, gate } = vi.hoisted(() => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { authFetch: vi.fn(), gate: { held, release } };
});
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../../src/lib/seating-arrange-controller", async (importOriginal) => {
  await gate.held;
  return importOriginal<typeof import("../../../src/lib/seating-arrange-controller")>();
});

import { __resetEventsCache } from "../../../src/lib/events-store";
import type { SeatingChart } from "../../../src/lib/seating-api";
import {
  chairOf,
  chartWith,
  guest,
  notSeatedRow,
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

const CHART: SeatingChart = chartWith({
  tables: [table("t1", { name: "Table 1", capacity: 4, xCm: 600, yCm: 500 })],
  guests: [guest("g_ada", "Ada", { tableId: "t1", seat: 0 }), guest("g_bo", "Bo")],
});

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Seating's writes and keys around the controller in Chromium", () => {
  it("holds a seat made before the controller's chunk loads, and sends it once it has", async () => {
    await page.viewport(1280, 1000);
    const writes = renderSeating(authFetch, CHART);
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    tableButton("Table 1").focus();
    await userEvent.keyboard("{Enter}");
    chairOf("t1", 1).focus();
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("dialog");
    await userEvent.click(within(menu).getByRole("button", { name: /^Bo Alpha/ }));
    for (let i = 0; i < 5; i++) await nextTask();
    expect(seatWrites(writes)).toEqual([]);

    gate.release();
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_bo@t1#1"]));
    await waitFor(() => expect(notSeatedRow("Bo Alpha")).toBeUndefined());
    for (let i = 0; i < 5; i++) await nextTask();
    expect(seatWrites(writes)).toEqual(["g_bo@t1#1"]);
  });

  it("undoes nothing for Ctrl+Z pressed inside a dialog, and undoes outside it", async () => {
    gate.release();
    await page.viewport(1280, 1000);
    const writes = renderSeating(authFetch, CHART, "list");
    await userEvent.click(await screen.findByRole("button", { name: "Seat Bo Alpha" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: /^Table 1/ }));
    await waitFor(() => expect(seatWrites(writes)).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled());

    await userEvent.click(screen.getByRole("button", { name: "Delete Table 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Table 1?" });
    within(dialog).getByRole("button", { name: "Keep" }).focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    for (let i = 0; i < 5; i++) await nextTask();
    expect(seatWrites(writes)).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Delete Table 1?" })).toBeTruthy();

    await userEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    document.body.focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(seatWrites(writes)).toHaveLength(2));
  });
});
