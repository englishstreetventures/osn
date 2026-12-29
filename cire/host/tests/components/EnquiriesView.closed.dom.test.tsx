import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetEnquiriesCache,
  peekCachedEnquiries,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import { enquiryRow, NO_BUDGET } from "../test-support/vendor-budget-server";

const LEFT = "Rosewood Barn has left Cire, so you can't write to them here any more.";
const ROW = enquiryRow({
  vendorName: "Rosewood Barn",
  zapChatId: "chat_1",
  status: "open",
  quotedMinor: null,
});
const MESSAGES = [
  { id: "msg_1", side: "couple", mine: true, senderName: null, body: "Free in March?" },
  { id: "msg_2", side: "vendor", mine: false, senderName: "Priya Raman", body: "We are free." },
].map((message, at) => ({ ...message, createdAt: 1_790_000_000_000 + at }));

let read: () => Response | Promise<Response>;

beforeEach(() => {
  setCachedBudget("wed_1", NO_BUDGET);
  setCachedEnquiries("wed_1", [ROW]);
  read = () => Response.json({ messages: MESSAGES, ended: false });
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? Response.json({ error: "listing_gone" }, { status: 409 }) : read(),
  );
});
afterEach(() => {
  cleanup();
  resetToasts();
  __resetEnquiriesCache();
  __resetBudgetCache();
  authFetch.mockReset();
});

const asks = () => authFetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
const show = () => render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />);
const openThread = async () =>
  fireEvent.click(await screen.findByRole("button", { name: /^Rosewood Barn/ }));
const reply = async () => {
  const box = await screen.findByPlaceholderText(/write a reply/i);
  box.focus();
  fireEvent.input(box, { target: { value: "Lovely!" } });
  fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
};

describe("a thread left open while its vendor left Cire", () => {
  it("keeps its messages and says so aloud, in place of the reply box and its words", async () => {
    show();
    await openThread();
    await screen.findByText("We are free.");
    await reply();
    expect(await screen.findByRole("alert")).toHaveTextContent(LEFT);
    expect(screen.getByText("Free in March?")).toBeInTheDocument();
    expect(screen.getByText("We are free.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/deleted their Musubi account/)).toBeNull();
    expect(toasts()).toEqual([]);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });

  it("closes the enquiry in the list too, and asks for nothing again", async () => {
    show();
    await openThread();
    await screen.findByText("We are free.");
    const before = asks().filter((ask) => ask.startsWith("GET"));
    await reply();
    await screen.findByRole("alert");
    expect(peekCachedEnquiries("wed_1")).toEqual([
      { ...ROW, status: "closed", closedAfter: "conversation" },
    ]);
    expect(screen.getByRole("button", { name: /^Rosewood Barn.*Closed/ })).toBeInTheDocument();
    expect(asks().filter((ask) => ask.startsWith("GET"))).toEqual(before);
  });

  it("says it with no alert once the thread is opened afresh", async () => {
    show();
    await openThread();
    await screen.findByText("We are free.");
    await reply();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await openThread();
    expect(await screen.findByText("We are free.")).toBeInTheDocument();
    expect(screen.getByText(LEFT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the messages that land after the refusal", async () => {
    let land: (res: Response) => void = () => {};
    read = () => new Promise((resolve) => (land = resolve));
    show();
    await openThread();
    await reply();
    expect(await screen.findByText(LEFT)).toBeInTheDocument();
    land(Response.json({ messages: MESSAGES, ended: false }));
    expect(await screen.findByText("We are free.")).toBeInTheDocument();
    expect(screen.getByText(LEFT)).toBeInTheDocument();
  });
});
