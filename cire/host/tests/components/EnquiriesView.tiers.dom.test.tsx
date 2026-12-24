import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
const redirectToLogin = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin,
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetDirectoryCache, hasLeftWedding } from "../../src/lib/directory-store";
import { __resetEnquiriesCache, type EnquiryListItem } from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { enquiryRow, NO_BUDGET } from "../test-support/vendor-budget-server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const BY_EMAIL = enquiryRow({
  vendorName: "Rosewood Barn",
  routing: "email",
  status: "open",
  quotedMinor: null,
  emailed: true,
});
const MOVED = { ...BY_EMAIL, routing: "thread", zapChatId: "chat_1", updatedAt: 9 } as const;

let rows: EnquiryListItem[];
let reach: () => Response;
let move: () => Response | Promise<Response>;

beforeEach(() => {
  rows = [BY_EMAIL];
  reach = () => json({ listing: {}, sharing: { enquired: "can_move", events: [] } });
  move = () => {
    rows = [MOVED];
    const { vendorName: _name, category: _category, ...enquiry } = MOVED;
    return json({ enquiry, created: false }, 201);
  };
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.href);
    if (pathname.endsWith("/reach")) return reach();
    if (pathname.endsWith("/move")) return move();
    if (pathname.endsWith("/budget")) return json(NO_BUDGET);
    if (pathname.endsWith("/vendors")) return json({ vendors: [] });
    if (pathname.endsWith("/messages")) return json({ messages: [], ended: false });
    if (pathname.endsWith("/enquiries")) return json({ enquiries: rows, nextCursor: null });
    throw new Error(`unexpected ${init?.method ?? "GET"} ${pathname}`);
  });
});
afterEach(() => {
  cleanup();
  resetToasts();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const asked = (end: string) =>
  authFetch.mock.calls.filter(([url]) => new URL(url, location.href).pathname.endsWith(end));
const show = (opts: { canEdit?: boolean; listLocked?: boolean } = {}) =>
  render(() => (
    <EnquiriesView
      weddingId="wed_1"
      currency="AUD"
      canEdit={opts.canEdit ?? true}
      listLocked={opts.listLocked ?? true}
    />
  ));
const row = (name = /Rosewood Barn/) => screen.findByRole("button", { name });
const openThread = async (name?: RegExp) => fireEvent.click(await row(name));
const OFFER = "Rosewood Barn now takes enquiries in Cire.";
const UNCHANGED = "Nothing changed: this vendor still replies by email.";
const moveButton = () =>
  screen.findByRole<HTMLButtonElement>("button", { name: "Move to a conversation" });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a quote on a plan without the vendor list", () => {
  it("shows the figure with no Add to budget, and reads no budget", async () => {
    rows = [enquiryRow({ quotedMinor: 480_000 })];
    show();
    await openThread(/Bower & Bloom/);
    await waitFor(() => expect(document.querySelector("[data-quote-card]")).not.toBeNull());
    expect(document.querySelector("[data-quote-card]")!.textContent).toContain("4,800");
    expect(screen.queryByRole("button", { name: "Add to budget" })).toBeNull();
    await settle();
    expect(asked("/budget")).toHaveLength(0);
  });

  it("reads the budget once when the plan rises with the thread open, and offers the quote", async () => {
    rows = [enquiryRow({ quotedMinor: 480_000 })];
    const [locked, setLocked] = createSignal(true);
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit listLocked={locked()} />);
    await openThread(/Bower & Bloom/);
    setLocked(false);
    flush();
    expect(await screen.findByRole("button", { name: "Add to budget" })).toBeTruthy();
    await waitFor(() => expect(asked("/budget")).toHaveLength(1));
    expect(screen.getByText("Bower & Bloom", { selector: "span.min-w-0" })).toBeTruthy();
  });

  it.each([
    [true, "Ask a vendor from Browse, and the conversation lands here."],
    [false, "Ask a vendor from My vendors or Browse, and the conversation lands here."],
  ])("says in an empty inbox where to ask from, list locked: %s", async (listLocked, words) => {
    rows = [];
    show({ listLocked });
    expect(await screen.findByText(words)).toBeTruthy();
  });
});

describe("the move of an email enquiry to a conversation", () => {
  it.each([true, false])("is offered on every plan, list locked: %s", async (listLocked) => {
    show({ listLocked });
    await openThread();
    expect(await screen.findByText(OFFER)).toBeTruthy();
    expect(await moveButton()).toBeTruthy();
    expect(asked("/reach")[0]![0]).toMatch(/\/directory\/dv_1\/reach$/);
  });

  it("asks once for each enquiry while the view is open", async () => {
    rows = [
      { ...BY_EMAIL, lastMessageAt: 2 },
      { ...BY_EMAIL, id: "enq_2", directoryVendorId: "dv_2", vendorName: "Quiet Quartet" },
    ];
    show();
    await openThread();
    await moveButton();
    await openThread(/Quiet Quartet/);
    expect(await screen.findByText("Quiet Quartet now takes enquiries in Cire.")).toBeTruthy();
    await openThread(/Rosewood Barn/);
    expect(await screen.findByText(OFFER)).toBeTruthy();
    expect(asked("/reach")).toHaveLength(2);
  });

  it("drops the note's advice that the vendor cannot answer here while the move is offered", async () => {
    show();
    await openThread();
    await moveButton();
    expect(screen.getByText("Sent to Rosewood Barn by email.")).toBeTruthy();
    expect(screen.queryByText(/once they subscribe/)).toBeNull();
  });

  it.each([
    ["the enquiry stands", () => json({ listing: {}, sharing: { enquired: "stands" } })],
    ["the read is refused", () => json({ error: "rate_limited" }, 429)],
    ["the API says nothing of it", () => json({ listing: {} })],
  ])("is not offered when %s", async (_label, answer) => {
    reach = answer;
    show();
    await openThread();
    await waitFor(() => expect(asked("/reach")).toHaveLength(1));
    await settle();
    expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
    expect(screen.getByText(/once they subscribe/)).toBeTruthy();
  });

  it.each([
    ["for a viewer", { canEdit: false }, {}],
    ["on a conversation", {}, { routing: "thread", zapChatId: "chat_1" }],
    ["on a closed enquiry", {}, { status: "closed" }],
  ] as const)("is not asked about %s", async (_label, opts, over) => {
    rows = [{ ...BY_EMAIL, ...over }];
    show(opts);
    await openThread();
    await waitFor(() => expect(asked("/messages")).toHaveLength(1));
    await settle();
    expect(asked("/reach")).toHaveLength(0);
  });

  it("turns the thread into a conversation, with focus in its reply box", async () => {
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    const reply = await screen.findByRole("textbox");
    expect(asked("/move")).toHaveLength(1);
    expect(asked("/move")[0]![1]).toEqual({ method: "POST" });
    expect(screen.queryByText(OFFER)).toBeNull();
    expect(screen.queryByText(/by email/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(reply));
    expect(toasts().map((t) => t.message)).toEqual(["Your enquiry is now a conversation in Cire"]);
    expect(await row()).toBeTruthy();
  });

  it.each([
    [true, /^We've emailed your message to Rosewood Barn\./],
    [false, /^Your message hasn't reached Rosewood Barn yet\./],
  ])(
    "says that the conversation is still to open when it is, emailed: %s",
    async (emailed, note) => {
      const waiting = { ...MOVED, zapChatId: null, emailed };
      rows = [{ ...BY_EMAIL, emailed }];
      move = () => {
        rows = [waiting];
        return json({ enquiry: waiting, created: false }, 201);
      };
      show();
      await openThread();
      const button = await moveButton();
      button.focus();
      fireEvent.click(button);
      expect(await screen.findByText(note)).toBeTruthy();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(toasts().map((t) => t.message)).toEqual([
        "Your enquiry moves to a conversation in Cire, usually within a day",
      ]);
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    },
  );

  it("sends one move however often it is pressed, and keeps focus on the button", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    flush();
    expect(button.textContent).toBe("Moving…");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    expect(asked("/move")).toHaveLength(1);
    answer(json({ enquiry: MOVED, created: false }, 201));
    await screen.findByRole("textbox");
  });

  it("says when nothing changed, in the offer's place, and offers it no more", async () => {
    move = () => json({ enquiry: BY_EMAIL, created: false }, 201);
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    const said = await screen.findByText(UNCHANGED);
    expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
    expect(screen.queryByText(OFFER)).toBeNull();
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    expect(toasts()).toEqual([]);
  });

  it("announces that nothing changed as it lands, and not when the thread is opened again", async () => {
    move = () => json({ enquiry: BY_EMAIL, created: false }, 201);
    show();
    await openThread();
    fireEvent.click(await moveButton());
    expect((await screen.findByRole("alert")).textContent).toBe(UNCHANGED);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByText(UNCHANGED)).toBeNull());
    await openThread();
    expect(await screen.findByText(UNCHANGED)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not announce that nothing changed when it landed on another thread", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    rows = [
      { ...BY_EMAIL, lastMessageAt: 2 },
      enquiryRow({ id: "enq_2", vendorName: "Quiet Quartet", zapChatId: "chat_2" }),
    ];
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await openThread(/Quiet Quartet/);
    answer(json({ enquiry: BY_EMAIL, created: false }, 201));
    await settle();
    await openThread();
    expect(await screen.findByText(UNCHANGED)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["and reads no vendors on a plan without the list", true, 0],
    ["and reads the vendors again on Crimson", false, 1],
  ])(
    "takes the listing out of the wedding when it has no such enquiry, %s",
    async (_label, listLocked, reads) => {
      setCachedVendors("wed_1", []);
      move = () => {
        rows = [];
        return json({ error: "enquiry_not_found" }, 404);
      };
      show({ listLocked });
      await openThread();
      const button = await moveButton();
      expect(hasLeftWedding("wed_1", "dv_1")).toBe(false);
      fireEvent.click(button);
      expect(await screen.findByText("No enquiries yet")).toBeTruthy();
      expect(hasLeftWedding("wed_1", "dv_1")).toBe(true);
      await settle();
      expect(asked("/vendors")).toHaveLength(reads);
      expect(hasCachedVendors("wed_1")).toBe(!listLocked);
    },
  );

  it("reads the list again when the wedding has no such enquiry, and the thread goes", async () => {
    move = () => {
      rows = [];
      return json({ error: "enquiry_not_found" }, 404);
    };
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText("No enquiries yet")).toBeTruthy();
    expect(screen.queryByText(OFFER)).toBeNull();
    expect(asked("/enquiries")).toHaveLength(2);
    expect(toasts().map((t) => t.message)).toEqual([
      "Your enquiry with Rosewood Barn is no longer in this wedding.",
    ]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("keeps the offer when the move fails, and says so", async () => {
    move = () => json({ error: "vendor_chat_unavailable" }, 503);
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual([
        "Messaging is temporarily unavailable. Please try again shortly.",
      ]),
    );
    expect((await moveButton()).getAttribute("aria-disabled")).toBeNull();
  });

  it("goes to sign in when the session has ended", async () => {
    move = () => json({ error: "unauthorized" }, 401);
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(toasts()).toEqual([]);
  });

  it("changes nothing on screen when the answer lands on another thread", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    rows = [
      { ...BY_EMAIL, lastMessageAt: 2 },
      enquiryRow({ id: "enq_2", vendorName: "Quiet Quartet", zapChatId: "chat_2" }),
    ];
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await openThread(/Quiet Quartet/);
    const here = await row(/Quiet Quartet/);
    here.focus();
    answer(json({ enquiry: MOVED, created: false }, 201));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(here.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(here);
  });
});
