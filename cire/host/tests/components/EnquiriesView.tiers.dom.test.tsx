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
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetDirectoryCache,
  freshDirectoryPage,
  hasLeftWedding,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  peekCachedEnquiries,
  removeCachedEnquiry,
  upsertCachedEnquiry,
} from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { enquiryRow, lineRow, NO_BUDGET } from "../test-support/vendor-budget-server";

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
let messages: () => object[];

beforeEach(() => {
  rows = [BY_EMAIL];
  reach = () => json({ listing: {}, sharing: { enquired: "can_move", events: [] } });
  move = () => {
    rows = [MOVED];
    const { vendorName: _name, category: _category, ...enquiry } = MOVED;
    return json({ enquiry, outcome: "moved" }, 201);
  };
  messages = () => [];
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.href);
    if (pathname.endsWith("/reach")) return reach();
    if (pathname.endsWith("/move")) return move();
    if (pathname.endsWith("/budget")) return json(NO_BUDGET);
    if (pathname.endsWith("/vendors")) return json({ vendors: [] });
    if (pathname.endsWith("/messages")) return json({ messages: messages(), ended: false });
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
const row = (name = /^Rosewood Barn/) => screen.findByRole("button", { name });
const openThread = async (name?: RegExp) => fireEvent.click(await row(name));
const OFFER = "Rosewood Barn now takes enquiries in Cire.";
const UNCHANGED = "Nothing changed: this enquiry is still an email.";
const ADVICE =
  "person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one.";
const SENDER_LEFT = `Nothing changed: the ${ADVICE}`;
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

  it("says nothing of the budget, whatever line an earlier plan linked to the vendor", async () => {
    setCachedBudget("wed_1", { ...NO_BUDGET, items: [lineRow({ vendorId: "ven_1" })] });
    rows = [enquiryRow({ quotedMinor: 480_000 })];
    show();
    await openThread(/Bower & Bloom/);
    await waitFor(() => expect(document.querySelector("[data-quote-card]")).not.toBeNull());
    expect(document.querySelector("[data-quote-card]")!.textContent).not.toMatch(/budget/i);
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
    const [url, init] = asked("/reach")[0]!;
    expect(url).toMatch(/\/directory\/dv_1\/reach$/);
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(init.body)).toEqual({ for: "thread" });
  });

  it("asks once for each enquiry while the view is open", async () => {
    rows = [
      { ...BY_EMAIL, lastMessageAt: 2 },
      { ...BY_EMAIL, id: "enq_2", directoryVendorId: "dv_2", vendorName: "Quiet Quartet" },
    ];
    show();
    await openThread();
    await moveButton();
    await openThread(/^Quiet Quartet/);
    expect(await screen.findByText("Quiet Quartet now takes enquiries in Cire.")).toBeTruthy();
    await openThread(/^Rosewood Barn/);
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

  it("does not send the couple elsewhere over a failed email while the move is offered", async () => {
    rows = [{ ...BY_EMAIL, emailed: false, emailFailed: true }];
    show();
    await openThread();
    await moveButton();
    expect(screen.getByText("We couldn't email Rosewood Barn.")).toBeTruthy();
    expect(screen.queryByText(/Try contacting/)).toBeNull();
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

  it("reads the messages again, so the first is no longer called undelivered", async () => {
    const first = {
      side: "couple",
      mine: true,
      senderName: null,
      body: "Are you free in March?",
      createdAt: 1,
    };
    rows = [{ ...BY_EMAIL, emailed: false }];
    messages = () => [{ ...first, id: rows[0]!.routing === "email" ? "pending" : "msg_1" }];
    show();
    await openThread();
    expect(await screen.findByText(/not delivered yet/i)).toBeTruthy();
    fireEvent.click(await moveButton());
    await waitFor(() => expect(screen.queryByText(/not delivered yet/i)).toBeNull());
    expect(screen.getAllByText("Are you free in March?")).toHaveLength(1);
    expect(asked("/messages")).toHaveLength(2);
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
        return json({ enquiry: waiting, outcome: "moved" }, 201);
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
    answer(json({ enquiry: MOVED, outcome: "moved" }, 201));
    await screen.findByRole("textbox");
  });

  it("says when nothing changed, in the offer's place, and offers it no more", async () => {
    move = () => json({ enquiry: BY_EMAIL, outcome: "by_email" }, 201);
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    const said = await screen.findByText(UNCHANGED);
    expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
    expect(screen.queryByText(OFFER)).toBeNull();
    expect(screen.getByText(/once they subscribe/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    expect(toasts()).toEqual([]);
  });

  it("says when the person who wrote it can no longer read it, and offers it no more", async () => {
    move = () => json({ enquiry: BY_EMAIL, outcome: "sender_left" }, 201);
    show();
    await openThread();
    fireEvent.click(await moveButton());
    expect((await screen.findByRole("alert")).textContent).toBe(SENDER_LEFT);
    expect(screen.queryByText(UNCHANGED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
    expect(screen.queryByText(/once they subscribe/)).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it("is not offered for an enquiry whose writer cannot read it, and the thread says why", async () => {
    reach = () => json({ listing: {}, sharing: { enquired: "sender_left", events: [] } });
    show();
    await openThread();
    expect(await screen.findByText(`The ${ADVICE}`)).toBeTruthy();
    expect(screen.getByText("Sent to Rosewood Barn by email.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Move to a conversation" })).toBeNull();
    expect(asked("/move")).toHaveLength(0);
  });

  it("drops the word of what a press did once the thread is opened again", async () => {
    move = () => json({ enquiry: BY_EMAIL, outcome: "sender_left" }, 201);
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await screen.findByText(SENDER_LEFT);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await openThread();
    expect(await screen.findByText(`The ${ADVICE}`)).toBeTruthy();
  });

  it("keeps the offer when nobody can say yet, and asks to try again", async () => {
    move = () => json({ error: "move_undecided" }, 503);
    show();
    await openThread();
    const button = await moveButton();
    button.focus();
    fireEvent.click(button);
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual([
        "We couldn't move your enquiry just now. Please try again shortly.",
      ]),
    );
    expect((await moveButton()).getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(await moveButton());
    expect(screen.queryByText(UNCHANGED)).toBeNull();
  });

  it("announces that nothing changed as it lands, and not when the thread is opened again", async () => {
    move = () => json({ enquiry: BY_EMAIL, outcome: "by_email" }, 201);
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
    await openThread(/^Quiet Quartet/);
    answer(json({ enquiry: BY_EMAIL, outcome: "by_email" }, 201));
    await settle();
    await openThread();
    expect(await screen.findByText(UNCHANGED)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["and reads no vendors on a plan without the list", true, 0],
    ["and reads the vendors again on Crimson", false, 1],
  ])(
    "offers Enquire on its listing again when the wedding has no such enquiry, %s",
    async (_label, listLocked, reads) => {
      setCachedVendors("wed_1", []);
      move = () => {
        rows = [];
        return json({ error: "enquiry_not_found" }, 404);
      };
      show({ listLocked });
      await openThread();
      setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
      fireEvent.click(await moveButton());
      expect(await screen.findByText("No enquiries yet")).toBeTruthy();
      expect(freshDirectoryPage("wed_1")).toBeNull();
      expect(hasLeftWedding("wed_1", "dv_1")).toBe(false);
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

  const QUARTET = enquiryRow({
    id: "enq_2",
    directoryVendorId: "dv_2",
    vendorName: "Quiet Quartet",
    zapChatId: "chat_2",
    lastMessageAt: 9,
  });

  it("closes a thread whose enquiry a co-host has deleted, and says which", async () => {
    rows = [QUARTET, BY_EMAIL];
    const answer = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/messages")) return answer(url, init);
      rows = [QUARTET];
      return json({ error: "enquiry_not_found" }, 404);
    });
    show();
    await openThread();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Rosewood Barn/ })).toBeNull(),
    );
    expect(await row(/^Quiet Quartet/)).toBeTruthy();
    expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
    expect(toasts().map((t) => t.message)).toEqual([
      "Your enquiry with Rosewood Barn is no longer in this wedding.",
    ]);
  });

  it("leaves another thread open when the move it left finds its enquiry gone", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    rows = [QUARTET, BY_EMAIL];
    show();
    await openThread();
    fireEvent.click(await moveButton());
    await openThread(/^Quiet Quartet/);
    rows = [QUARTET];
    answer(json({ error: "enquiry_not_found" }, 404));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    await settle();
    expect(document.querySelector("[data-enquiry-thread]")!.textContent).toContain("Quiet Quartet");
  });

  it("puts no row back when a move lands for an enquiry the inbox has let go", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    rows = [QUARTET, BY_EMAIL];
    show();
    await openThread();
    fireEvent.click(await moveButton());
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    removeCachedEnquiry("wed_1", BY_EMAIL.id);
    answer(json({ enquiry: MOVED, outcome: "moved" }, 201));
    await settle();
    expect(peekCachedEnquiries("wed_1")!.map(({ id }) => id)).toEqual(["enq_2"]);
    expect(toasts()).toEqual([]);
  });

  it("keeps what the inbox has learned of the enquiry since the move was sent", async () => {
    let answer: (res: Response) => void = () => {};
    move = () => new Promise((resolve) => (answer = resolve));
    show();
    await openThread();
    fireEvent.click(await moveButton());
    upsertCachedEnquiry("wed_1", {
      ...MOVED,
      status: "quoted",
      quotedMinor: 480_000,
      updatedAt: 12,
    });
    answer(json({ enquiry: MOVED, outcome: "moved" }, 201));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(peekCachedEnquiries("wed_1")).toMatchObject([{ status: "quoted", updatedAt: 12 }]);
  });

  it("closes a thread whose enquiry a co-host has deleted when a reply finds it gone", async () => {
    rows = [{ ...MOVED, lastMessageAt: 2 }];
    const answer = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/messages") || init?.method !== "POST") return answer(url, init);
      rows = [];
      return json({ error: "enquiry_not_found" }, 404);
    });
    show();
    await openThread();
    fireEvent.input(await screen.findByRole("textbox"), { target: { value: "Is March free?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("No enquiries yet")).toBeTruthy();
    await settle();
    expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
    expect(toasts().map((t) => t.message)).toEqual([
      "Your enquiry with Rosewood Barn is no longer in this wedding.",
    ]);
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
    await openThread(/^Quiet Quartet/);
    const here = await row(/^Quiet Quartet/);
    here.focus();
    answer(json({ enquiry: MOVED, outcome: "moved" }, 201));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(here.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(here);
  });
});
