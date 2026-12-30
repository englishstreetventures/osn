import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetEnquiriesCache, type EnquiryListItem } from "../../src/lib/enquiries-store";
import { RETURN_FRESH_MS } from "../../src/lib/wedding-cache";
import { enquiryRow, NO_BUDGET } from "../test-support/vendor-budget-server";

const NOW = 1_800_000_000_000;
const LEFT = "Rosewood Barn has left Cire, so you can't write to them here any more.";
const ROW = enquiryRow({
  vendorName: "Rosewood Barn",
  zapChatId: "chat_1",
  status: "open",
  quotedMinor: null,
});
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
let answerReply: (answer: Response) => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
  rows = [ROW];
  setCachedBudget("wed_1", NO_BUDGET);
  authFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return new Promise<Response>((resolve) => {
        answerReply = resolve;
      });
    }
    return Promise.resolve(
      Response.json(
        url.endsWith("/messages")
          ? { messages: [MESSAGE], ended: false }
          : { enquiries: rows, nextCursor: null },
      ),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
  __resetEnquiriesCache();
  __resetBudgetCache();
  authFetch.mockReset();
});

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

it.each([
  ["a second after", 1_000],
  ["within the second of", 0],
])(
  "keeps an enquiry closed that a read found closed %s a reply still on its way",
  async (_, later) => {
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
    await screen.findByText("We are free.");
    fireEvent.input(await screen.findByPlaceholderText(/write a reply/i), {
      target: { value: "Yes!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
    await waitFor(() => expect(answerReply).toBeDefined());

    rows = [{ ...ROW, status: "closed", closedAfter: "conversation", updatedAt: NOW + later }];
    setVisibility("hidden");
    vi.setSystemTime(epochMilliseconds() + RETURN_FRESH_MS);
    setVisibility("visible");
    expect(await screen.findByText(LEFT)).toBeInTheDocument();

    const { vendorName: _name, category: _category, ...enquiry } = ROW;
    answerReply(
      Response.json(
        { message: SENT, enquiry: { ...enquiry, lastMessageAt: NOW, updatedAt: NOW } },
        { status: 201 },
      ),
    );
    expect(await screen.findByText("Yes!")).toBeInTheDocument();
    expect(screen.getByText(LEFT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Rosewood Barn.*Closed/ })).toBeInTheDocument();
  },
);
