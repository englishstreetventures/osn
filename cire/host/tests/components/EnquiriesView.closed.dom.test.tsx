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
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  peekCachedEnquiries,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  peekCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { enquiryRow, NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";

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
].map((message, at) => Object.assign(message, { createdAt: 1_790_000_000_000 + at }));

type Answer = () => Response | Promise<Response>;
let read: Answer;
let send: Answer;
let move: Answer;

beforeEach(() => {
  setCachedBudget("wed_1", NO_BUDGET);
  setCachedEnquiries("wed_1", [ROW]);
  setCachedVendors("wed_1", [
    vendorRow({ directoryVendorId: "dv_1", name: "Rosewood Barn" }),
    vendorRow({ id: "ven_2", directoryVendorId: "dv_2", name: "Quiet Quartet" }),
  ]);
  setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
  read = () => Response.json({ messages: MESSAGES, ended: false });
  send = () => Response.json({ error: "listing_gone" }, { status: 409 });
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/move")) return move();
    if (url.endsWith("/reach"))
      return Response.json({ listing: {}, sharing: { enquired: "can_move", events: [] } });
    return init?.method === "POST" ? send() : read();
  });
});
afterEach(() => {
  cleanup();
  resetToasts();
  __resetEnquiriesCache();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetVendorsCache();
  authFetch.mockReset();
});

const asks = () => authFetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
const show = () => render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit />);
const openThread = async (name = /^Rosewood Barn/) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const listsAreStale = () => {
  expect(hasCachedVendors("wed_1")).toBe(false);
  expect(peekCachedVendors("wed_1")?.map((row) => row.listingGone === true)).toEqual([true, false]);
  expect(freshDirectoryPage("wed_1")).toBeNull();
};
const inThread = () => document.querySelector("[data-enquiry-thread]")!;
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

  it("has My vendors and Browse read again when they next open, and not before", async () => {
    show();
    await openThread();
    await screen.findByText("We are free.");
    expect(hasCachedVendors("wed_1")).toBe(true);
    await reply();
    await screen.findByRole("alert");
    listsAreStale();
    expect(asks().filter((ask) => /\/(vendors|directory)$/.test(ask))).toEqual([]);
  });

  it("says so aloud, and takes the focus, over messages that didn't load", async () => {
    read = () => Response.json({ error: "Internal error" }, { status: 500 });
    show();
    await openThread();
    const unread = (await screen.findByRole("alert")).textContent;
    await reply();
    await waitFor(() =>
      expect(screen.getAllByRole("alert").map((line) => line.textContent)).toEqual([unread, LEFT]),
    );
    await waitFor(() => expect(inThread()).toContainElement(document.activeElement as HTMLElement));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    read = () => new Promise(() => {});
    await openThread();
    expect(screen.getByText(LEFT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the messages of another thread alone when the refusal lands there", async () => {
    let refuse: (res: Response) => void = () => {};
    send = () => new Promise((resolve) => (refuse = resolve));
    const other = enquiryRow({ ...ROW, id: "enq_2", vendorName: "Quiet Quartet" });
    setCachedEnquiries("wed_1", [ROW, other]);
    show();
    await openThread();
    await screen.findByText("We are free.");
    await reply();
    read = () => Response.json({ messages: [{ ...MESSAGES[1], body: "Two violins." }] });
    await openThread(/^Quiet Quartet/);
    await screen.findByText("Two violins.");
    refuse(Response.json({ error: "listing_gone" }, { status: 409 }));
    await screen.findByRole("button", { name: /^Rosewood Barn.*Closed/ });
    expect(screen.getByText("Two violins.")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(LEFT)).toBeNull();
  });
});

describe("a move asked for once the vendor had left Cire", () => {
  const BY_EMAIL = enquiryRow({
    vendorName: "Rosewood Barn",
    routing: "email",
    status: "open",
    emailed: true,
    quotedMinor: null,
  });
  const EMAILED = "We emailed your message to Rosewood Barn. They have since left Cire.";
  const closed = (outcome: "by_email" | "moved") => {
    const { vendorName: _name, category: _category, ...row } = BY_EMAIL;
    return Response.json(
      { enquiry: { ...row, status: "closed", closedAfter: "email", updatedAt: 9 }, outcome },
      { status: 201 },
    );
  };
  const press = async () => {
    const button = await screen.findByRole("button", { name: "Move to a conversation" });
    button.focus();
    fireEvent.click(button);
  };
  const start = (rows: EnquiryListItem[] = [BY_EMAIL]) => {
    setCachedEnquiries("wed_1", rows);
    read = () => Response.json({ messages: MESSAGES.slice(0, 1), ended: false });
    show();
    return openThread();
  };

  it.each(["by_email", "moved"] as const)(
    "keeps what the answer says, and says that alone: %s",
    async (outcome) => {
      move = () => closed(outcome);
      await start();
      await press();
      expect(await screen.findByRole("alert")).toHaveTextContent(EMAILED);
      expect(peekCachedEnquiries("wed_1")).toEqual([
        { ...BY_EMAIL, status: "closed", closedAfter: "email", updatedAt: 9 },
      ]);
      expect(screen.getByText("Free in March?")).toBeInTheDocument();
      expect(screen.queryByText(/Nothing changed/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
      expect(toasts()).toEqual([]);
      await waitFor(() =>
        expect(inThread()).toContainElement(document.activeElement as HTMLElement),
      );
      listsAreStale();
    },
  );

  it("says nothing in another thread the reader has opened since", async () => {
    let land: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (land = resolve));
    await start([BY_EMAIL, enquiryRow({ ...ROW, id: "enq_2", vendorName: "Quiet Quartet" })]);
    await press();
    read = () => Response.json({ messages: [{ ...MESSAGES[1], body: "Two violins." }] });
    await openThread(/^Quiet Quartet/);
    await screen.findByText("Two violins.");
    land(closed("by_email"));
    await screen.findByRole("button", { name: /^Rosewood Barn.*Closed/ });
    expect(screen.getByText("Two violins.")).toBeInTheDocument();
    expect(screen.queryByText(EMAILED)).toBeNull();
    expect(toasts()).toEqual([]);
  });
});
