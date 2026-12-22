import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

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
import {
  centre,
  chairOf,
  chartWith,
  guest,
  previewSeats,
  renderSeating,
  seatWrites,
  table,
} from "../../test-support/seating-floor";

beforeEach(async () => {
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

const CHART = chartWith({
  tables: [table("t3", { name: "Long", capacity: 6, xCm: 1400, yCm: 800 })],
  guests: [
    guest("g_cy", "Cy", { lastName: "Charlie", householdId: "h_c" }),
    guest("g_di", "Di", { lastName: "Charlie", householdId: "h_c" }),
    guest("g_eve", "Eve", { lastName: "Echo", tableId: "t3", seat: 1 }),
  ],
  households: [{ id: "h_c", name: "Charlie" }],
});

async function tap(el: Element) {
  const at = centre(el);
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const banner = () => document.querySelector<HTMLElement>("[data-pick-banner]");

async function pickCharlie() {
  await page.viewport(1280, 1000);
  const writes = renderSeating(authFetch, CHART);
  await screen.findByRole("group", { name: "Floor plan, Plan 1" });
  expect(matchMedia("(pointer: coarse)").matches).toBe(true);
  await tap(await screen.findByRole("button", { name: "Seat 2 together: Charlie" }));
  await waitFor(() => expect(banner()).not.toBeNull());
  return writes;
}

describe("Seat guests by touch in Chromium", () => {
  it("previews on a chair's first tap, moves the preview on another chair, and seats on the second tap", async () => {
    const writes = await pickCharlie();
    await tap(chairOf("t3", 2));
    await waitFor(() => expect(previewSeats("t3")).toEqual([2, 3]));
    expect(within(banner()!).getByRole("button", { name: "Seat 2 here" })).toBeTruthy();
    expect(seatWrites(writes)).toEqual([]);

    await tap(chairOf("t3", 4));
    await waitFor(() => expect(previewSeats("t3")).toEqual([4, 5]));
    expect(seatWrites(writes)).toEqual([]);

    await tap(chairOf("t3", 4));
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_cy@t3#4,g_di@t3#5"]));
    await waitFor(() => expect(banner()).toBeNull());
  });

  it("seats the previewed chairs from the banner's button", async () => {
    const writes = await pickCharlie();
    await tap(chairOf("t3", 2));
    const button = await within(banner()!).findByRole("button", { name: "Seat 2 here" });
    expect(seatWrites(writes)).toEqual([]);
    await tap(button);
    await waitFor(() => expect(seatWrites(writes)).toEqual(["g_cy@t3#2,g_di@t3#3"]));
    await waitFor(() => expect(banner()).toBeNull());
  });
});
