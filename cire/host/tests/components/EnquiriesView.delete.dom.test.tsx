import { AuthExpiredError } from "@shared/rp-auth";
import { resetToasts, toast, Toaster, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch, redirect } = vi.hoisted(() => ({ authFetch: vi.fn(), redirect: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: redirect,
}));

import EnquiriesView from "../../src/components/EnquiriesView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetDeletedEnquiries } from "../../src/lib/deleted-enquiries";
import {
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetEnquiriesCache,
  type EnquiryListItem,
  invalidateEnquiries,
  peekCachedEnquiries,
} from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  hasCachedVendors,
  peekCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { enquiryRow, NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ROSES = enquiryRow({ vendorName: "Blue Roses", lastMessageAt: 2 });
const BAND = enquiryRow({
  id: "enq_2",
  vendorId: "ven_2",
  directoryVendorId: "dv_2",
  vendorName: "The Band",
});
const SAID =
  "Deleted your enquiry with “Blue Roses” and what you shared with it. The vendor keeps any email they already got.";

let rows: EnquiryListItem[];
let nextCursor: string | null;
let remove: () => Response | Promise<Response>;

beforeEach(() => {
  rows = [ROSES, BAND];
  nextCursor = null;
  remove = () => {
    rows = rows.filter((row) => row.id !== ROSES.id);
    return json({ ok: true });
  };
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.href);
    if (init?.method === "DELETE") return remove();
    if (pathname.endsWith("/reach"))
      return json({ listing: {}, mustWait: null, sharing: { enquired: "can_move", events: [] } });
    if (pathname.endsWith("/budget")) return json(NO_BUDGET);
    if (pathname.endsWith("/messages")) return json({ messages: [], ended: false });
    if (pathname.endsWith("/enquiries")) return json({ enquiries: rows, nextCursor });
    throw new Error(`unexpected ${init?.method ?? "GET"} ${pathname}`);
  });
});
afterEach(() => {
  cleanup();
  resetToasts();
  __resetDeletedEnquiries();
  __resetBudgetCache();
  __resetDirectoryCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  vi.clearAllMocks();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const deletes = () => authFetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
const said = () => toasts().map((t) => String(t.message));
const row = (name = /^Blue Roses/) => screen.findByRole("button", { name });
const gone = () => screen.queryByRole("button", { name: /^Blue Roses/ });
const show = (opts: { canEdit?: boolean; listLocked?: boolean } = {}) =>
  render(() => (
    <EnquiriesView
      weddingId="wed_1"
      currency="AUD"
      canEdit={opts.canEdit ?? true}
      listLocked={opts.listLocked ?? true}
    />
  ));
const deleteButton = () => screen.findByRole("button", { name: "Delete enquiry with Blue Roses" });
async function press(detail = 1) {
  fireEvent.click(await row());
  const button = await deleteButton();
  button.focus();
  fireEvent.click(button, { detail });
}

describe("deleting an enquiry from its thread", () => {
  it.each([true, false])(
    "goes back to the list and says what goes and what the vendor keeps, list locked: %s",
    async (listLocked) => {
      show({ listLocked });
      await press();
      expect(gone()).toBeNull();
      expect(await row(/^The Band/)).toBeTruthy();
      expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
      expect(said()).toEqual([SAID]);
      expect(deletes()).toHaveLength(0);
      const list = document.activeElement!;
      expect(list).not.toBe(document.body);
      expect(list.contains(await row(/^The Band/))).toBe(true);
    },
  );

  it("sends the delete once the toast has gone, and the enquiry stays away from a later read", async () => {
    show();
    await press();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(deletes()[0]![0]).toMatch(/\/weddings\/wed_1\/enquiries\/enq_1$/);
    await settle();
    cleanup();
    invalidateEnquiries("wed_1");
    show();
    expect(await row(/^The Band/)).toBeTruthy();
    expect(gone()).toBeNull();
  });

  it("puts it back on Undo with focus on its row, and sends nothing", async () => {
    render(() => <Toaster position="bottom-right" />);
    show();
    await press(0);
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "Undo deleting your enquiry with “Blue Roses”",
      ),
    );
    toasts()[0]!.action!.onClick();
    expect(document.activeElement).toBe(await row());
    expect(said()).toContain("Restored your enquiry with “Blue Roses”");
    await settle();
    expect(document.querySelector("[data-enquiry-thread]")).toBeNull();
    expect(deletes()).toHaveLength(0);
  });

  it("gives a row waiting on Undo the time of a reply that was out", async () => {
    rows = [{ ...ROSES, zapChatId: "chat_1", status: "open" }, BAND];
    let land: (res: Response) => void = () => {};
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === "POST" && url.endsWith("/messages")
        ? new Promise((resolve) => (land = resolve))
        : rest(url, init),
    );
    show();
    fireEvent.click(await row());
    fireEvent.input(await screen.findByPlaceholderText(/write a reply/i), {
      target: { value: "Lovely!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await deleteButton(), { detail: 1 });
    expect(gone()).toBeNull();
    const message = {
      id: "msg_1",
      side: "couple",
      mine: true,
      senderName: null,
      body: "Lovely!",
      createdAt: 9_000,
    };
    const { vendorName: _name, category: _category, ...stored } = rows[0]!;
    land(json({ message, enquiry: { ...stored, lastMessageAt: 9_000, updatedAt: 9_000 } }, 201));
    await settle();
    expect(gone()).toBeNull();
    expect(peekCachedEnquiries("wed_1")!.find((e) => e.id === ROSES.id)?.lastMessageAt).toBe(9_000);
  });

  it("leaves the way to older enquiries when every one shown was deleted", async () => {
    rows = [ROSES];
    nextCursor = "2.enq_1";
    show();
    await press();
    expect(screen.queryByText("No enquiries yet")).toBeNull();
    const more = await screen.findByRole("button", { name: "Load more enquiries" });
    rows = [BAND];
    nextCursor = null;
    fireEvent.click(more);
    await waitFor(async () => expect(document.activeElement).toBe(await row(/^The Band/)));
    expect(gone()).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more enquiries" })).toBeNull();
  });

  it("puts it back when the delete is refused, and says so over the list", async () => {
    remove = () => json({ error: "nope" }, 500);
    show();
    await press();
    toast.dismiss(toasts()[0]!.id);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't delete your enquiry with “Blue Roses”.",
    );
    expect(await row()).toBeTruthy();
    resetToasts();
    await press();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends both deletes when a second enquiry goes while the first waits", async () => {
    show();
    await press();
    fireEvent.click(await row(/^The Band/));
    fireEvent.click(await screen.findByRole("button", { name: "Delete enquiry with The Band" }), {
      detail: 1,
    });
    for (const { id } of toasts()) toast.dismiss(id);
    await waitFor(() => expect(deletes()).toHaveLength(2));
    expect(deletes().map(([url]) => String(url).split("/").at(-1))).toEqual(["enq_1", "enq_2"]);
  });

  it("reads the inbox and Browse again when the delete is refused", async () => {
    setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
    remove = () => {
      rows = [...rows, enquiryRow({ id: "enq_3", vendorName: "Quiet Quartet" })];
      return json({ error: "nope" }, 500);
    };
    show();
    await press();
    toast.dismiss(toasts()[0]!.id);
    expect(await row(/^Quiet Quartet/)).toBeTruthy();
    expect(freshDirectoryPage("wed_1")).toBeNull();
  });

  it("reads the inbox again on Undo when a next page was refused meanwhile", async () => {
    nextCursor = "2.enq_1";
    show();
    await press();
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.includes("cursor=") ? json({ error: "forbidden" }, 403) : rest(url, init),
    );
    const undo = toasts()[0]!.action!;
    fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^The Band/ })).toBeNull());
    undo.onClick();
    expect(await row()).toBeTruthy();
    expect(await row(/^The Band/)).toBeTruthy();
  });

  it("takes an enquiry a co-host deleted first as deleted", async () => {
    remove = () => json({ error: "enquiry_not_found" }, 404);
    show();
    await press();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(deletes()).toHaveLength(1));
    await settle();
    expect(gone()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["the API answers so", () => json({ error: "unauthorized" }, 401)],
    [
      "the refresh fails",
      () => {
        throw new AuthExpiredError();
      },
    ],
  ])("goes to sign in when the session has ended, and %s", async (_label, answer) => {
    remove = answer;
    show();
    await press();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(redirect).toHaveBeenCalled());
    await settle();
    expect(gone()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the vendor in My vendors", async () => {
    setCachedVendors("wed_1", [vendorRow({ directoryVendorId: "dv_1", name: "Blue Roses" })]);
    show({ listLocked: false });
    await press();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(deletes()).toHaveLength(1));
    await settle();
    expect(peekCachedVendors("wed_1")!.map((v) => v.name)).toEqual(["Blue Roses"]);
    expect(hasCachedVendors("wed_1")).toBe(true);
  });

  it("is not offered to a co-host who can only look", async () => {
    show({ canEdit: false });
    fireEvent.click(await row());
    await screen.findByRole("button", { name: "Back" });
    expect(screen.queryByRole("button", { name: /^Delete enquiry/ })).toBeNull();
  });

  it.each([
    ["moved", () => json({ enquiry: { ...ROSES, routing: "thread" }, outcome: "moved" }, 201)],
    ["is gone", () => json({ error: "enquiry_not_found" }, 404)],
    ["failed", () => json({ error: "move_undecided" }, 503)],
  ])("says nothing of a move that was out when it was deleted, and %s", async (_label, answer) => {
    rows = [{ ...ROSES, routing: "email", status: "open", emailed: true }, BAND];
    let land: (res: Response) => void = () => {};
    const rest = authFetch.getMockImplementation()!;
    authFetch.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith("/move") ? new Promise((resolve) => (land = resolve)) : rest(url, init),
    );
    show();
    fireEvent.click(await row());
    fireEvent.click(await screen.findByRole("button", { name: "Move to a conversation" }));
    fireEvent.click(await deleteButton(), { detail: 1 });
    land(answer());
    await settle();
    expect(said()).toEqual([SAID]);
    expect(gone()).toBeNull();
  });
});
