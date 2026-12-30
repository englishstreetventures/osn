import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const redirectToLogin = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin,
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  type EnquiryMessage,
  peekCachedEnquiries,
} from "../../src/lib/enquiries-store";
import { RETURN_FRESH_MS } from "../../src/lib/wedding-cache";
import { enquiryRow, NO_BUDGET } from "../test-support/vendor-budget-server";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const roses = enquiryRow({
  id: "enq_roses",
  vendorName: "Blue Roses",
  zapChatId: "chat_roses",
  status: "open",
  quotedMinor: null,
  lastMessageAt: NOW - 2 * DAY,
});
const strings = enquiryRow({
  id: "enq_strings",
  vendorName: "Southbank Strings",
  zapChatId: "chat_strings",
  status: "open",
  quotedMinor: null,
  lastMessageAt: NOW - DAY,
});
const message = (over: Partial<EnquiryMessage> = {}): EnquiryMessage => ({
  id: "msg_1",
  side: "vendor",
  mine: false,
  senderName: "Priya Raman",
  body: "We are free that day.",
  createdAt: NOW - 2 * DAY,
  ...over,
});
const sentReply = message({
  id: "msg_sent",
  side: "couple",
  mine: true,
  senderName: null,
  body: "Lovely!",
  createdAt: NOW + 1_234,
});

let rows: EnquiryListItem[];
let messages: EnquiryMessage[];
let list: () => Response | Promise<Response>;
let thread: () => Response | Promise<Response>;
let reply: () => Response | Promise<Response>;

const listReads = () =>
  authFetch.mock.calls.filter(([url]) => /\/enquiries(\?.*)?$/.test(String(url))).length;
const threadReads = () =>
  authFetch.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/messages") && init?.method !== "POST",
  ).length;

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};
const awayFor = (ms: number) => {
  setVisibility("hidden");
  vi.setSystemTime(epochMilliseconds() + ms);
  setVisibility("visible");
};
const settledBut = async (method: string | null) => {
  const { calls, results } = authFetch.mock;
  await Promise.all(
    results.flatMap(({ value }, i) => (calls[i]![1]?.method === method ? [] : [value])),
  );
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
const settled = () => settledBut(null);
const gone = () => Response.json({ error: "enquiry_not_found" }, { status: 404 });
const ROSES_GONE = "Your enquiry with Blue Roses is no longer in this wedding.";
const NARROW_LIST_HIDDEN = "@max-3xl/enquiries:hidden";
const holdList = () => {
  let land: (res: Response) => void = () => {};
  list = () => new Promise<Response>((resolve) => (land = resolve));
  return (enquiries: EnquiryListItem[], nextCursor: string | null = null) =>
    land(Response.json({ enquiries, nextCursor }));
};
const show = () => render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
const row = (name: RegExp) => screen.findByRole("button", { name });
const cached = (id: string) => peekCachedEnquiries("wed_1")?.find((e) => e.id === id);
const send = async (words: string) => {
  fireEvent.input(await screen.findByPlaceholderText(/write a reply/i), {
    target: { value: words },
  });
  fireEvent.click(screen.getByRole("button", { name: /^send$/i }));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
  __resetEnquiriesCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  vi.mocked(toast.error).mockClear();
  redirectToLogin.mockReset();
  rows = [strings, roses];
  messages = [message()];
  list = () => Response.json({ enquiries: rows, nextCursor: null });
  thread = () => Response.json({ messages, ended: false });
  reply = () => Response.json({ message: sentReply }, { status: 201 });
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.href);
    if (init?.method === "POST" && pathname.endsWith("/messages")) return reply();
    if (pathname.endsWith("/messages")) return thread();
    if (pathname.endsWith("/enquiries")) return list();
    return Response.json({ vendors: [] });
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "visibilityState");
  vi.useRealTimers();
});

describe("EnquiriesView: a reply's time", () => {
  it.each([
    { clock: "three days ahead", skew: 3 * DAY },
    { clock: "three days behind", skew: -3 * DAY },
  ])("gives the row the server's time on a browser $clock", async ({ skew }) => {
    vi.setSystemTime(NOW + skew);
    const { vendorName: _name, category: _category, ...stored } = roses;
    reply = () =>
      Response.json(
        { message: sentReply, enquiry: { ...stored, lastMessageAt: NOW + 1_000 } },
        { status: 201 },
      );
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(NOW + 1_000));
    expect(cached("enq_roses")).toMatchObject({ vendorName: "Blue Roses", category: "florals" });
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_roses", "enq_strings"]);
    expect(listReads()).toBe(1);
  });

  it("gives the row the message's time where the answer holds no enquiry", async () => {
    vi.setSystemTime(NOW + 3 * DAY);
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(sentReply.createdAt));
  });

  it.each([
    { shape: "with the enquiry", enquiry: { lastMessageAt: NOW + 1_000, updatedAt: 2 } },
    { shape: "with the message alone", enquiry: null },
  ])("keeps a quote the list brought while the reply was out, answered $shape", async (answer) => {
    let land: (res: Response) => void = () => {};
    reply = () => new Promise<Response>((resolve) => (land = resolve));
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    const quoted = { quotedMinor: 480_000, lastMessageAt: NOW + 5_000, updatedAt: 3 };
    rows = [{ ...roses, status: "quoted", ...quoted }, strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(cached("enq_roses")?.quotedMinor).toBe(480_000));
    await settledBut("POST");
    const { vendorName: _name, category: _category, ...stored } = roses;
    const enquiry = answer.enquiry && { ...stored, ...answer.enquiry };
    land(Response.json({ message: sentReply, ...(enquiry && { enquiry }) }, { status: 201 }));
    expect(await screen.findByText("Lovely!")).toBeInTheDocument();
    expect(cached("enq_roses")).toMatchObject({ status: "quoted", ...quoted });
  });

  it("changes the row that was replied to when another is open by the time it lands", async () => {
    let land: (res: Response) => void = () => {};
    reply = () => new Promise<Response>((resolve) => (land = resolve));
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    fireEvent.click(await row(/^Southbank Strings/));
    land(Response.json({ message: sentReply }, { status: 201 }));
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(sentReply.createdAt));
    expect(cached("enq_strings")?.lastMessageAt).toBe(strings.lastMessageAt);
  });
});

describe("EnquiriesView: coming back to the tab", () => {
  const quoted = {
    ...roses,
    status: "quoted" as const,
    quotedMinor: 480_000,
    lastMessageAt: NOW + 5_000,
  };

  it("shows a quote sent meanwhile, with one read of the list", async () => {
    show();
    await row(/^Southbank Strings/);
    rows = [quoted, strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(async () => expect(await row(/^Blue Roses/)).toHaveTextContent("$4,800"));
    expect(screen.getAllByRole("button")[0]).toHaveTextContent("Blue Roses");
    expect(listReads()).toBe(2);
    expect(threadReads()).toBe(0);
  });

  it("shows a vendor's answer in the open thread, keeping the draft and the focus", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    const box = await screen.findByPlaceholderText(/write a reply/i);
    fireEvent.input(box, { target: { value: "Could you also" } });
    box.focus();

    rows = [quoted, strings];
    messages = [
      message({ id: "msg_2", body: "Here is our quote.", createdAt: NOW + 5_000 }),
      message(),
    ];
    awayFor(RETURN_FRESH_MS);

    expect(await screen.findByText("Here is our quote.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/write a reply/i)).toBe(box);
    expect(box).toHaveValue("Could you also");
    expect(box).toHaveFocus();
    expect(await row(/^Blue Roses/)).toHaveAttribute("aria-current", "true");
    expect(listReads()).toBe(2);
    expect(threadReads()).toBe(2);
  });

  it("shows a message sent in the same second as the last one read", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    messages = [message({ id: "msg_2", body: "Shall we call?" }), message()];
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByText("Shall we call?")).toBeInTheDocument();
    expect(listReads()).toBe(2);
    expect(threadReads()).toBe(2);
  });

  it("reads a thread opened during the list read once", async () => {
    show();
    await row(/^Blue Roses/);
    const land = holdList();
    awayFor(RETURN_FRESH_MS);
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    land(rows);
    await settled();
    expect(threadReads()).toBe(1);
  });

  it("keeps an open enquiry that page one does not hold while its thread still answers", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    rows = [strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(threadReads()).toBe(2));
    await settled();
    expect(screen.getByText("We are free that day.")).toBeInTheDocument();
    expect(await row(/^Blue Roses/)).toHaveAttribute("aria-current", "true");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reads nothing when the list was read moments ago", async () => {
    show();
    await row(/^Blue Roses/);
    awayFor(RETURN_FRESH_MS - 1);
    await settled();
    expect(listReads()).toBe(1);
  });

  it("reads nothing while the tab is hidden", async () => {
    show();
    await row(/^Blue Roses/);
    vi.setSystemTime(NOW + DAY);
    setVisibility("hidden");
    await settled();
    expect(listReads()).toBe(1);
  });

  it("reads nothing once the view has gone", async () => {
    const { unmount } = show();
    await row(/^Blue Roses/);
    unmount();
    awayFor(DAY);
    await settled();
    expect(listReads()).toBe(1);
  });

  it("sends no other read of the thread on returns made while one is out", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    let land: (res: Response) => void = () => {};
    thread = () => new Promise<Response>((resolve) => (land = resolve));
    for (const reads of [2, 3, 4]) {
      awayFor(RETURN_FRESH_MS);
      await waitFor(() => expect(listReads()).toBe(reads));
      await waitFor(() => expect(threadReads()).toBe(2));
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    }
    expect(threadReads()).toBe(2);
    land(Response.json({ messages: [message({ body: "Here is our quote." })], ended: false }));
    expect(await screen.findByText("Here is our quote.")).toBeInTheDocument();
  });

  it("keeps the messages when their read fails, and asks again on the next return", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    rows = [quoted, strings];
    thread = () => Response.json({ error: "vendor_chat_unavailable" }, { status: 503 });
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(threadReads()).toBe(2));
    await settled();
    expect(screen.getByText("We are free that day.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    messages = [
      message({ id: "msg_2", body: "Here is our quote.", createdAt: NOW + 5_000 }),
      message(),
    ];
    thread = () => Response.json({ messages, ended: false });
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByText("Here is our quote.")).toBeInTheDocument();
  });

  it("keeps a reply sent during the read of its thread, though the read after it fails", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    thread = () => new Promise<Response>(() => {});
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(threadReads()).toBe(2));
    thread = () => Response.json({ error: "vendor_chat_unavailable" }, { status: 503 });
    await send("Lovely!");
    await waitFor(() => expect(threadReads()).toBe(3));
    expect(await screen.findByText("Lovely!")).toBeInTheDocument();
    expect(screen.getByText("We are free that day.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes an open enquiry that a co-host has deleted, and says so", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    (await screen.findByPlaceholderText(/write a reply/i)).focus();
    rows = [strings];
    thread = gone;
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByText(/pick an enquiry/i)).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(ROSES_GONE);
    expect(screen.queryByRole("button", { name: /^Blue Roses/ })).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    await settled();
    expect(listReads()).toBe(2);
    expect(threadReads()).toBe(2);
  });

  it("closes a deleted enquiry opened during the list read, and shows the list again", async () => {
    show();
    await row(/^Blue Roses/);
    const land = holdList();
    let landThread: (res: Response) => void = () => {};
    thread = () => new Promise<Response>((resolve) => (landThread = resolve));
    awayFor(RETURN_FRESH_MS);
    fireEvent.click(await row(/^Blue Roses/));
    await waitFor(() => expect(threadReads()).toBe(1));
    land([strings]);
    await waitFor(() => expect(listReads()).toBe(2));
    await Promise.resolve();
    expect(document.querySelector("[data-enquiry-thread]")).not.toBeNull();
    landThread(gone());
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(ROSES_GONE));
    expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
    expect((await row(/^Southbank Strings/)).closest("[tabindex]")).not.toHaveClass(
      NARROW_LIST_HIDDEN,
    );
  });

  it.each([
    { status: 403, code: "forbidden" },
    { status: 404, code: "wedding_not_found" },
  ])("takes the messages away when their read answers $status $code", async ({ status, code }) => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    thread = () => Response.json({ error: code }, { status });
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("We are free that day.")).not.toBeInTheDocument();
  });

  it("keeps the list, and says nothing, when the read fails", async () => {
    show();
    await row(/^Blue Roses/);
    list = () => Response.json({ error: "internal" }, { status: 500 });
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(listReads()).toBe(2));
    await settled();
    expect(await row(/^Blue Roses/)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("empties the list, and closes the thread, for a host who has lost the wedding", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    list = () => Response.json({ error: "forbidden" }, { status: 403 });
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your enquiries.");
    expect(screen.queryByText("We are free that day.")).not.toBeInTheDocument();
    expect(screen.getByText(/pick an enquiry/i)).toBeInTheDocument();
  });

  it("sends a host who is signed out to sign in", async () => {
    show();
    await row(/^Blue Roses/);
    list = () => Response.json({ error: "unauthorised" }, { status: 401 });
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
  });

  it("reads the list again when a reply lands during the read", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    let land: (res: Response) => void = () => {};
    list = () => new Promise<Response>((resolve) => (land = resolve));
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(listReads()).toBe(2));
    const before = rows;
    messages = [sentReply, message()];
    await send("Lovely!");
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(sentReply.createdAt));

    rows = [{ ...roses, lastMessageAt: NOW + 9_000 }, strings];
    list = () => Response.json({ enquiries: rows, nextCursor: null });
    land(Response.json({ enquiries: before, nextCursor: null }));
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(NOW + 9_000));
    expect(listReads()).toBe(3);
    expect(screen.getByText("Lovely!")).toBeInTheDocument();
  });
});

describe("EnquiriesView: an enquiry the wedding does not have", () => {
  const holdReply = () => {
    let land: (res: Response) => void = () => {};
    reply = () => new Promise<Response>((resolve) => (land = resolve));
    return () => land(gone());
  };

  it("is told of once when a reply finds it gone after its row has left the list", async () => {
    const land = holdReply();
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    rows = [strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(cached("enq_roses")).toBeUndefined());
    expect(toast.error).not.toHaveBeenCalled();
    land();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await settled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(ROSES_GONE);
  });

  it("is told of once when its thread and a reply both find it gone", async () => {
    const land = holdReply();
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await send("Lovely!");
    rows = [strings];
    thread = gone;
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    land();
    await settled();
    await settled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(ROSES_GONE);
  });
});

describe("EnquiriesView: focus after a return to the tab", () => {
  const inboxList = () => document.querySelector("[tabindex='-1']:has(ul)");

  it("goes to the list when the focused row has gone", async () => {
    show();
    (await row(/^Blue Roses/)).focus();
    rows = [strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(cached("enq_roses")).toBeUndefined());
    await settled();
    expect(inboxList()).toHaveFocus();
  });

  it("goes to the list when Load more has gone", async () => {
    list = () => Response.json({ enquiries: rows, nextCursor: "1.enq_roses" });
    show();
    (await screen.findByRole("button", { name: "Load more enquiries" })).focus();
    list = () => Response.json({ enquiries: rows, nextCursor: null });
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(inboxList()).toHaveFocus());
  });

  it("goes to the reply box when the move button has gone", async () => {
    const byEmail = { ...roses, routing: "email", zapChatId: null, emailed: true } as const;
    rows = [strings, byEmail];
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/reach")
        ? Response.json({ listing: {}, sharing: { enquired: "can_move", events: [] } })
        : rest(url, init),
    );
    show();
    fireEvent.click(await row(/^Blue Roses/));
    (await screen.findByRole("button", { name: "Move to a conversation" })).focus();
    rows = [strings, { ...roses, updatedAt: 9 }];
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByPlaceholderText(/write a reply/i)).toBeInTheDocument();
    await settled();
    expect(screen.getByPlaceholderText(/write a reply/i)).toHaveFocus();
  });

  it("stays in the thread when its reply box goes with the conversation", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    (await screen.findByPlaceholderText(/write a reply/i)).focus();
    thread = () => Response.json({ messages: [], ended: true });
    awayFor(RETURN_FRESH_MS);
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/write a reply/i)).not.toBeInTheDocument(),
    );
    await settled();
    expect(document.activeElement?.closest("[data-enquiry-thread]")).not.toBeNull();
  });

  it("goes to the list's place when the read of the list is refused", async () => {
    show();
    (await row(/^Blue Roses/)).focus();
    list = () => Response.json({ error: "forbidden" }, { status: 403 });
    awayFor(RETURN_FRESH_MS);
    const notice = await screen.findByRole("alert");
    await settled();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toContainElement(notice);
  });

  it("is left alone when it was nowhere in the view", async () => {
    show();
    await row(/^Blue Roses/);
    rows = [strings];
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(cached("enq_roses")).toBeUndefined());
    await settled();
    expect(document.body).toHaveFocus();
  });
});

describe("EnquiriesView: what a return to the tab says", () => {
  const said = () =>
    screen
      .queryAllByRole("status")
      .map((status) => status.textContent)
      .filter(Boolean);
  const open = async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
  };
  const vendorWrites = (id: string, body: string) => {
    messages = [message({ id, body, createdAt: NOW + 5_000 }), ...messages];
  };

  it("names the vendor whose message has arrived, in a region already there", async () => {
    await open();
    expect(said()).toEqual([]);
    const regions = screen.getAllByRole("status");
    vendorWrites("msg_2", "Here is our quote.");
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(said()).toEqual(["New message from Blue Roses"]));
    const region = regions.find((status) => status.textContent)!;
    expect(region).toBeInTheDocument();
    expect(region).toHaveClass("sr-only");
    expect(region.closest("[tabindex]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(said()).toEqual([]));
  });

  it("counts them when there are more, and says no message twice", async () => {
    await open();
    vendorWrites("msg_2", "Here is our quote.");
    vendorWrites("msg_3", "It holds until May.");
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(said()).toEqual(["2 new messages from Blue Roses"]));
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(threadReads()).toBe(3));
    await settled();
    expect(said()).toEqual([]);
  });

  it("says nothing of a co-host's reply", async () => {
    await open();
    messages = [{ ...sentReply, body: "From my co-host" }, ...messages];
    awayFor(RETURN_FRESH_MS);
    expect(await screen.findByText("From my co-host")).toBeInTheDocument();
    expect(said()).toEqual([]);
  });
});

describe("EnquiriesView: Load more", () => {
  const nextPage = { ...roses, id: "enq_older", vendorName: "Old Oak Films", lastMessageAt: 1 };
  let later: () => Response;
  const laterReads = () =>
    authFetch.mock.calls.filter(([url]) => String(url).includes("cursor=")).length;
  const pressMore = async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));

  beforeEach(() => {
    later = () => Response.json({ enquiries: [nextPage], nextCursor: null });
    list = () => Response.json({ enquiries: rows, nextCursor: "1.enq_roses" });
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.includes("cursor=") ? later() : rest(url, init),
    );
  });

  async function leaveInboxStale() {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    const land = holdList();
    awayFor(RETURN_FRESH_MS);
    await waitFor(() => expect(listReads()).toBe(2));
    await send("Lovely!");
    await waitFor(() => expect(cached("enq_roses")?.lastMessageAt).toBe(sentReply.createdAt));
    list = () => Response.json({ error: "internal" }, { status: 503 });
    land(rows, "1.enq_roses");
    await waitFor(() => expect(listReads()).toBe(3));
    await settled();
  }

  it("reads the list again first when a read of it was dropped and the next one failed", async () => {
    await leaveInboxStale();
    list = () => Response.json({ enquiries: rows, nextCursor: "1.enq_roses" });
    await pressMore();
    expect(await row(/^Old Oak Films/)).toBeInTheDocument();
    expect(laterReads()).toBe(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says so when that read fails too, and keeps the list", async () => {
    await leaveInboxStale();
    await pressMore();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(laterReads()).toBe(0);
    expect(await row(/^Blue Roses/)).toBeInTheDocument();
  });

  it("keeps the rows, the open thread and the draft when the next page fails", async () => {
    show();
    fireEvent.click(await row(/^Blue Roses/));
    fireEvent.input(await screen.findByPlaceholderText(/write a reply/i), {
      target: { value: "Could you also" },
    });
    later = () => Response.json({ error: "internal" }, { status: 503 });
    await pressMore();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await settled();
    expect(await row(/^Southbank Strings/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/write a reply/i)).toHaveValue("Could you also");
    expect(screen.getByRole("button", { name: "Load more enquiries" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes the open thread when the next page is refused, so the list's notice shows", async () => {
    let refuse: (res: Response) => void = () => {};
    show();
    await row(/^Blue Roses/);
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation((url: string, init?: RequestInit) =>
      url.includes("cursor=")
        ? new Promise<Response>((resolve) => (refuse = resolve))
        : rest(url, init),
    );
    await pressMore();
    fireEvent.click(await row(/^Blue Roses/));
    await screen.findByText("We are free that day.");
    refuse(Response.json({ error: "forbidden" }, { status: 403 }));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Couldn't load your enquiries.");
    expect(notice.closest("[tabindex]")).not.toHaveClass(NARROW_LIST_HIDDEN);
    expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
  });
});
