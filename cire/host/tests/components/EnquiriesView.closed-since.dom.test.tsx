import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import { __resetEnquiriesCache, type EnquiryListItem } from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { RETURN_FRESH_MS } from "../../src/lib/wedding-cache";
import { enquiryRow, NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";

const NOW = 1_800_000_000_000;
const LEFT = "Rosewood Barn has left Cire, so you can't write to them here any more.";
const ROW = enquiryRow({
  vendorName: "Rosewood Barn",
  zapChatId: "chat_1",
  status: "open",
  quotedMinor: null,
});
const CLOSED = {
  ...ROW,
  status: "closed" as const,
  closedAfter: "conversation" as const,
  updatedAt: NOW,
};
const MESSAGE = {
  id: "msg_1",
  side: "vendor",
  mine: false,
  senderName: "Priya Raman",
  body: "We are free.",
  createdAt: NOW - 1_000,
};
const SENT = {
  ...MESSAGE,
  id: "msg_2",
  side: "couple",
  mine: true,
  senderName: null,
  body: "Yes!",
};

let rows: EnquiryListItem[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
  rows = [ROW];
  setCachedBudget("wed_1", NO_BUDGET);
  setCachedVendors("wed_1", [vendorRow({ directoryVendorId: "dv_1", name: "Rosewood Barn" })]);
  setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const { vendorName: _name, category: _category, ...enquiry } = CLOSED;
      return Response.json({ message: SENT, enquiry }, { status: 201 });
    }
    if (url.endsWith("/messages")) return Response.json({ messages: [MESSAGE], ended: false });
    return Response.json({ enquiries: rows, nextCursor: null });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
  resetToasts();
  __resetEnquiriesCache();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetVendorsCache();
  authFetch.mockReset();
});

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};
const awayAWhile = () => {
  setVisibility("hidden");
  vi.setSystemTime(epochMilliseconds() + RETURN_FRESH_MS);
  setVisibility("visible");
};
const openThread = async () => {
  render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />);
  fireEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
  await screen.findByText("We are free.");
};
const listsAreStale = () => {
  expect(freshDirectoryPage("wed_1")).toBeNull();
  expect(hasCachedVendors("wed_1")).toBe(false);
};

it("closes an open thread on a return to the tab, once the inbox says its vendor has left", async () => {
  await openThread();
  (await screen.findByPlaceholderText(/write a reply/i)).focus();
  expect(freshDirectoryPage("wed_1")).not.toBeNull();
  rows = [CLOSED];
  awayAWhile();
  expect(await screen.findByText(LEFT)).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByText("We are free.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Rosewood Barn.*Closed/ })).toBeInTheDocument();
  await waitFor(listsAreStale);
  expect(document.activeElement?.closest("[data-enquiry-thread]")).not.toBeNull();
  expect(toasts()).toEqual([]);
});

it("leaves Browse and My vendors as they are for an enquiry that was closed already", async () => {
  rows = [CLOSED];
  await openThread();
  awayAWhile();
  await waitFor(() =>
    expect(authFetch.mock.calls.filter(([url]) => String(url).endsWith("/messages"))).toHaveLength(
      2,
    ),
  );
  expect(freshDirectoryPage("wed_1")).not.toBeNull();
  expect(hasCachedVendors("wed_1")).toBe(true);
});

it("closes the thread on a reply that was sent as the vendor left, and shows the reply", async () => {
  await openThread();
  fireEvent.input(await screen.findByPlaceholderText(/write a reply/i), {
    target: { value: "Yes!" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(LEFT);
  expect(screen.getByText("Yes!")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  listsAreStale();
});
