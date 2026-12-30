import { AuthExpiredError } from "@shared/rp-auth";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import EnquiriesView from "../../src/components/EnquiriesView";
import ModuleShell from "../../src/components/ModuleShell";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetDeletedEnquiries } from "../../src/lib/deleted-enquiries";
import {
  __resetDirectoryCache,
  type BrowseListing,
  invalidateDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetEnquiriesCache,
  invalidateEnquiries,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { __resetWeddingScope, closeWeddingScope } from "../../src/lib/wedding-scope";
import { NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

const { authFetch, redirect } = vi.hoisted(() => ({ authFetch: vi.fn(), redirect: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: redirect,
}));

const LISTING: BrowseListing = {
  id: "dv_1",
  name: "Blue Roses",
  description: null,
  categories: ["florals"],
  locationText: null,
  priceBand: null,
  priceMinMinor: null,
  priceMaxMinor: null,
  website: null,
  instagram: null,
  inWedding: false,
  enquired: false,
};
const ROSES = vendorRow({ id: "ven_old", directoryVendorId: "dv_1", name: "Blue Roses" });
const BAND = vendorRow({ id: "ven_band", name: "The Band", category: "music_entertainment" });

interface Stored {
  id: string;
  vendorId: string;
  message: string;
}

const server = {
  vendors: [] as VendorRow[],
  enquiries: [] as Stored[],
  second: "stands" as "stands" | "can_move",
  sentToday: new Set<string>(),
  limit: 20,
  log: [] as string[],
  refuseDelete: false,
  refuseSend: false,
  addedWithoutRow: false,
  listStatus: 200,
  listExpired: false,
  hold: {} as Record<string, Promise<void> | undefined>,
  posted: [] as Record<string, unknown>[],
  repliesByEmail: false,
  canReceive: true,
  refuseReach: false,
  guests: null as number | null,
  offer: [] as { id: string; name: string; date: string; canSendName: boolean }[],
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

function refusal(listingId: string) {
  const nextAt = epochMillisecondsToIso(epochMilliseconds() + 3 * 3_600_000);
  if (server.sentToday.has(listingId)) return { error: "enquired_recently", nextAt };
  const { limit } = server;
  return server.sentToday.size >= limit ? { error: "enquiry_limit", limit, nextAt } : null;
}

function vendorForListing(): VendorRow {
  const there = server.vendors.find((v) => v.directoryVendorId === "dv_1");
  if (there) return there;
  const made = { ...ROSES, id: "ven_new" };
  server.vendors = [...server.vendors, made];
  return made;
}

const inboxRow = ({ id, vendorId }: Stored) => ({
  id,
  weddingId: "wed_1",
  directoryVendorId: id === "enq_band" ? "dv_band" : "dv_1",
  vendorId,
  zapChatId: null,
  routing: "thread" as const,
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open" as const,
  createdBy: "p_me",
  quotedMinor: null,
  lastMessageAt: 1,
  createdAt: 1,
  updatedAt: 1,
  vendorName: id === "enq_band" ? "The Band" : "Blue Roses",
  category: "florals",
});

async function answer(url: string, init?: RequestInit): Promise<Response> {
  const path = new URL(url, "https://api.test").pathname;
  const method = init?.method ?? "GET";
  if (method === "DELETE") {
    server.log.push("DELETE");
    await server.hold.delete;
    if (server.refuseDelete) return json({}, 500);
    const gone = path.split("/").at(-1);
    if (path.includes("/enquiries/")) {
      const there = server.enquiries.some((e) => e.id === gone);
      server.enquiries = server.enquiries.filter((e) => e.id !== gone);
      return there ? json({ ok: true }) : json({ error: "enquiry_not_found" }, 404);
    }
    server.vendors = server.vendors.filter((v) => v.id !== gone);
    server.enquiries = server.enquiries.filter((e) => e.vendorId !== gone);
    return json({ ok: true });
  }
  if (path.endsWith("/reach")) {
    const enquired = server.enquiries.length > 0 ? server.second : null;
    const events = enquired ? [] : server.offer;
    await server.hold.reach;
    if (server.refuseReach) return json({}, 500);
    const { repliesByEmail, canReceive } = server;
    const listing = { id: "dv_1", repliesByEmail, canReceive };
    return json({
      listing,
      mustWait: refusal(path.split("/").at(-2)!),
      sharing: { enquired, events, guestCountEstimate: enquired ? null : server.guests },
    });
  }
  if (path.endsWith("/enquiries") && method === "POST") {
    server.log.push("ENQUIRE");
    await server.hold.send;
    if (server.refuseSend) return json({ error: "vendor_cannot_receive" }, 409);
    const sent = JSON.parse(String(init!.body)) as { message: string; directoryVendorId: string };
    const { message } = sent;
    const stored = server.enquiries[0];
    const refused = stored ? null : refusal(sent.directoryVendorId);
    if (refused) return json(refused, refused.error === "enquiry_limit" ? 429 : 409);
    server.posted.push(sent);
    server.sentToday.add(sent.directoryVendorId);
    const enquiry = stored ?? { id: "enq_new", vendorId: vendorForListing().id, message };
    if (!stored) server.enquiries = [enquiry];
    return json(
      { enquiry: { ...enquiry, routing: "thread", lastMessageAt: 1 }, created: !stored },
      201,
    );
  }
  if (path.endsWith("/enquiries")) {
    server.log.push("INBOX");
    const enquiries = server.enquiries.map(inboxRow);
    await server.hold.inbox;
    return json({ enquiries, nextCursor: null });
  }
  if (path.endsWith("/directory/dv_1/add")) {
    server.log.push("ADD");
    if (server.vendors.some((v) => v.directoryVendorId === "dv_1")) return json({}, 409);
    const vendor = vendorForListing();
    return json(server.addedWithoutRow ? {} : { vendor }, 201);
  }
  if (path.endsWith("/vendors")) {
    if (server.listExpired) throw new AuthExpiredError();
    const vendors = server.vendors;
    await server.hold.list;
    return json({ vendors }, server.listStatus);
  }
  if (path.endsWith("/directory")) {
    const inWedding = server.vendors.some((v) => v.directoryVendorId === "dv_1");
    const enquired = server.enquiries.some((e) => e.id !== "enq_band");
    return json({ listings: [{ ...LISTING, inWedding, enquired }], total: 1 });
  }
  if (path.endsWith("/budget")) return json(NO_BUDGET);
  if (path.endsWith("/events")) return json([]);
  if (path.endsWith("/rsvps")) return json({ events: [] });
  if (path.endsWith("/tasks")) return json({ tasks: [], viewerHostId: null });
  return json({});
}

function held(kind: "delete" | "send" | "list" | "inbox" | "reach"): () => void {
  let release: () => void = () => {};
  server.hold[kind] = new Promise((resolve) => (release = resolve));
  return () => {
    server.hold[kind] = undefined;
    release();
  };
}

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  __resetEnquiriesCache();
  __resetDirectoryCache();
  __resetEventsCache();
  __resetRsvpsCache();
  __resetSettingsCache();
  __resetTasksCache();
  __resetWeddingScope();
  setCachedBudget("wed_1", NO_BUDGET);
  Object.assign(server, {
    vendors: [BAND],
    enquiries: [],
    second: "stands",
    sentToday: new Set(),
    limit: 20,
    log: [],
    refuseDelete: false,
    refuseSend: false,
    addedWithoutRow: false,
    listStatus: 200,
    listExpired: false,
    hold: {},
    posted: [],
    repliesByEmail: false,
    canReceive: true,
    refuseReach: false,
    guests: null,
    offer: [],
  });
  redirect.mockReset();
  authFetch.mockReset();
  authFetch.mockImplementation(answer);
});

afterEach(async () => {
  resetToasts();
  __resetDeletedEnquiries();
  cleanup();
  await settled();
});

const settled = () => new Promise((done) => setTimeout(done, 20));
const said = () => toasts().map((t) => String(t.message));
const deleteToast = () => toasts().find((t) => String(t.message).startsWith("Deleted"));
const enquiryStands = () => screen.queryByText(/already enquired with this vendor/i);
const message = () => screen.getByRole("textbox", { name: "Your message" });
const openComposer = async (vendor = "Blue Roses") => {
  fireEvent.click(await screen.findByRole("button", { name: `Enquire with ${vendor}` }));
  await waitFor(() =>
    expect(authFetch.mock.calls.some(([url]) => String(url).endsWith("/reach"))).toBe(true),
  );
  await settled();
};
const pressSend = (words = "Hello") => {
  fireEvent.input(message(), { target: { value: words } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
const browse = () => render(() => <DirectoryBrowseView weddingId="wed_1" canEdit={true} />);

function deleteOneACohostAddedThenBrowse(enquired = false, listings = [LISTING]) {
  server.vendors = [BAND, ROSES];
  if (enquired) server.enquiries = [{ id: "enq_old", vendorId: ROSES.id, message: "First" }];
  setCachedVendors("wed_1", server.vendors);
  setFreshDirectoryPage("wed_1", { listings, total: listings.length });
  const mine = render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
  openVendor("Blue Roses");
  fireEvent.click(screen.getByRole("button", { name: "Delete Blue Roses" }), { detail: 1 });
  mine.unmount();
  browse();
}

describe("a vendor's listing written to while its delete waits", () => {
  it("keeps the vendor and the enquiry it sent", async () => {
    deleteOneACohostAddedThenBrowse();
    await openComposer();
    expect(deleteToast()).toBeDefined();
    expect(server.log).toEqual([]);
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    const waiting = deleteToast();
    if (waiting) toast.dismiss(waiting.id);
    await waitFor(() => expect(server.log).toContain("DELETE"));
    await settled();
    expect(server.enquiries.map((e) => e.message)).toEqual(["Hello"]);
    expect(server.vendors.map((v) => v.id)).toEqual(["ven_band", "ven_new"]);
    expect(server.log).toEqual(["DELETE", "ENQUIRE"]);
  });

  it("still offers the couple's details to send with it", async () => {
    deleteOneACohostAddedThenBrowse();
    await openComposer();
    expect(deleteToast()).toBeDefined();
    expect(screen.getByRole("region", { name: "What this vendor will get" })).toBeInTheDocument();
  });

  it("leaves Undo up when the enquiry is to another vendor", async () => {
    deleteOneACohostAddedThenBrowse(false, [LISTING, { ...LISTING, id: "dv_2", name: "Red Barn" }]);
    await openComposer("Red Barn");
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.log).toEqual(["ENQUIRE"]);
    expect(deleteToast()).toBeDefined();
  });

  it("holds the enquiry back until a DELETE already out is answered", async () => {
    deleteOneACohostAddedThenBrowse();
    const release = held("delete");
    toast.dismiss(deleteToast()!.id);
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    await openComposer();
    pressSend();
    await settled();
    expect(server.log).toEqual(["DELETE"]);
    release();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.enquiries).toHaveLength(1);
  });

  it("sends it on the row that stayed when the DELETE is refused, and says both", async () => {
    server.refuseDelete = true;
    deleteOneACohostAddedThenBrowse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.log).toEqual(["DELETE", "ENQUIRE"]);
    expect(said()).toContain("Couldn't delete “Blue Roses”. It is back in My vendors.");
    expect(server.enquiries.map((e) => e.vendorId)).toEqual(["ven_old"]);
  });

  it.each(["stands", "can_move"] as const)(
    "does not send the couple to an enquiry that goes with the vendor (%s)",
    async (second) => {
      server.second = second;
      deleteOneACohostAddedThenBrowse(true);
      await openComposer();
      expect(enquiryStands()).toBeNull();
      pressSend("Again");
      await waitFor(() => expect(said()).toContain("Enquiry sent"));
      expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
    },
  );

  it.each(["stands", "can_move"] as const)(
    "sends nothing, and says the enquiry stands, when the DELETE is refused (%s)",
    async (second) => {
      server.second = second;
      server.refuseDelete = true;
      deleteOneACohostAddedThenBrowse(true);
      await openComposer();
      pressSend("Again");
      await waitFor(() => expect(enquiryStands()).not.toBeNull());
      await settled();
      expect(server.log).toEqual(["DELETE"]);
      expect(said()).not.toContain("Enquiry sent");
      expect(message()).toHaveValue("Again");
    },
  );

  it("says the enquiry stands once Undo brings its vendor back", async () => {
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    expect(enquiryStands()).toBeNull();
    deleteToast()!.action!.onClick();
    await waitFor(() => expect(enquiryStands()).not.toBeNull());
    expect(server.log).toEqual([]);
  });

  it("says a later enquiry stands, once the delete is over", async () => {
    deleteOneACohostAddedThenBrowse(true);
    toast.dismiss(deleteToast()!.id);
    await waitFor(() => expect(server.vendors).toHaveLength(1));
    await settled();
    server.enquiries = [{ id: "enq_cohost", vendorId: "ven_new", message: "Theirs" }];
    await openComposer();
    expect(enquiryStands()).not.toBeNull();
  });

  it("says it stands out loud, with focus still in the composer, when the DELETE is refused", async () => {
    server.refuseDelete = true;
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    pressSend("Again");
    await waitFor(() => expect(enquiryStands()?.closest("[role=alert]")).toBeTruthy());
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
  });

  it("leaves focus in the message when an enquiry that can move stands after all", async () => {
    server.second = "can_move";
    server.refuseDelete = true;
    deleteOneACohostAddedThenBrowse(true);
    const release = held("delete");
    await openComposer();
    pressSend("Again");
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    message().focus();
    release();
    await screen.findByText(/Send moves your first message/);
    await settled();
    expect(message()).toHaveFocus();
  });

  it.each(["stands", "can_move"] as const)(
    "sends nothing, and says so, when it was closed and then the DELETE is refused (%s)",
    async (second) => {
      server.second = second;
      server.refuseDelete = true;
      deleteOneACohostAddedThenBrowse(true);
      const release = held("delete");
      await openComposer();
      pressSend("Again");
      await waitFor(() => expect(server.log).toEqual(["DELETE"]));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      release();
      await waitFor(() =>
        expect(said()).toContain("Nothing was sent: you've already enquired with this vendor."),
      );
      await settled();
      expect(server.log).toEqual(["DELETE"]);
    },
  );

  const BY_EMAIL = "This vendor replies by email and will receive your email address.";
  const NO_ADDRESS = "This vendor can't take enquiries yet: their listing has no email address.";

  it("says at Send that the vendor gets the couple's address, before the delete goes", async () => {
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    expect(screen.queryByText(BY_EMAIL)).toBeNull();
    server.repliesByEmail = true;
    pressSend("Again");
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${BY_EMAIL} Send again to go ahead.`,
    );
    expect(message()).toHaveValue("Again");
    expect(server.log).toEqual([]);
    expect(deleteToast()).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(server.posted).toHaveLength(1));
    expect(server.posted[0]).toMatchObject({ message: "Again", repliesByEmailShown: true });
    expect(server.log.slice(0, 2)).toEqual(["DELETE", "ENQUIRE"]);
  });

  it("stops for it when Send was pressed before the composer had read it", async () => {
    server.repliesByEmail = true;
    deleteOneACohostAddedThenBrowse();
    const landReach = held("reach");
    await openComposer();
    pressSend();
    await settled();
    expect(server.log).toEqual([]);
    landReach();
    expect(await screen.findByText(`${BY_EMAIL} Send again to go ahead.`)).toBeInTheDocument();
    await settled();
    expect(server.log).toEqual([]);
  });

  it("asks for no second Send when the composer showed it from the start", async () => {
    server.repliesByEmail = true;
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    expect(screen.getByText(BY_EMAIL)).toBeInTheDocument();
    pressSend("Again");
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.posted[0]).toMatchObject({ repliesByEmailShown: true });
  });

  it("says at Send that the vendor can't take enquiries, before the delete goes", async () => {
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    server.canReceive = false;
    pressSend("Again");
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_ADDRESS);
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(message()).toHaveValue("Again");
    expect(server.log).toEqual([]);
    deleteToast()!.action!.onClick();
    await waitFor(() => expect(enquiryStands()).not.toBeNull());
    expect(server.enquiries.map((e) => e.message)).toEqual(["First"]);
  });

  it.each([
    ["can't take enquiries", { canReceive: false }, /can't take enquiries/],
    ["replies by email", { repliesByEmail: true }, /repl(y|ies) by email/],
  ])(
    "says so in a toast, and sends nothing, when it was closed at Send and the vendor %s",
    async (_label, given, words) => {
      deleteOneACohostAddedThenBrowse(true);
      await openComposer();
      Object.assign(server, given);
      const landReach = held("reach");
      pressSend("Again");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      landReach();
      await waitFor(() => expect(said().some((line) => words.test(line))).toBe(true));
      await settled();
      expect(server.log).toEqual([]);
      expect(deleteToast()).toBeDefined();
    },
  );

  it("sends the details as they were when Send was pressed", async () => {
    deleteOneACohostAddedThenBrowse();
    const release = held("delete");
    await openComposer();
    const area = screen.getByRole("textbox", { name: /area/i });
    fireEvent.input(area, { target: { value: "Bowral" } });
    pressSend();
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    fireEvent.input(area, { target: { value: "Berry" } });
    release();
    await waitFor(() => expect(server.posted).toHaveLength(1));
    expect(server.posted[0]).toMatchObject({ details: { area: "Bowral" } });
  });

  const CEREMONY = { id: "evt_1", name: "Ceremony", date: "2027-03-06", canSendName: true };

  it.each([
    ["an event", { offer: [CEREMONY] }],
    ["only a guest number", { guests: 140 }],
  ])("offers %s before it sends, once the earlier enquiry has gone", async (_label, has) => {
    Object.assign(server, has);
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    pressSend("Again");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can now choose what this vendor will get. Send again to go ahead.",
    );
    expect(screen.getByRole("region", { name: "What this vendor will get" })).toBeInTheDocument();
    expect(server.log).toEqual(["DELETE"]);
    expect(message()).toHaveValue("Again");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
  });

  it("makes that offer in an alert of its own when the vendor replies by email", async () => {
    Object.assign(server, { offer: [CEREMONY], repliesByEmail: true });
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    const standing = screen.getByText(/will receive your email address/i);
    pressSend("Again");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "You can now choose what this vendor will get. Send again to go ahead.",
    );
    expect(standing.isConnected).toBe(true);
    expect(standing).toHaveTextContent(/^This vendor replies by email[^.]*\.$/);
  });

  it("sends without a stop when what to offer cannot be read", async () => {
    server.offer = [CEREMONY];
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    server.refuseReach = true;
    pressSend("Again");
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
  });

  it("sends without a stop when the composer was closed as the earlier enquiry went", async () => {
    server.offer = [CEREMONY];
    deleteOneACohostAddedThenBrowse(true);
    const release = held("delete");
    await openComposer();
    pressSend("Again");
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    release();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
  });

  const RECENT = /^It's too soon to write to this vendor again\. You can send your enquiry /;

  it.each([
    ["wrote to the vendor today", () => server.sentToday.add("dv_1"), RECENT],
    [
      "has sent all it may today",
      () => Object.assign(server, { limit: 3, sentToday: new Set(["dv_7", "dv_8", "dv_9"]) }),
      /^This wedding has sent 3 enquiries in the last 24 hours\. You can send the next one /,
    ],
  ])(
    "says so as it opens and at Send, with the delete still to take back, when the wedding %s",
    async (_label, given, words) => {
      given();
      deleteOneACohostAddedThenBrowse(true);
      await openComposer();
      expect(screen.getByText(words)).toBeInTheDocument();
      pressSend("Again");
      expect(await screen.findByRole("alert")).toHaveTextContent(words);
      expect(message()).toHaveValue("Again");
      expect(server.log).toEqual([]);
      deleteToast()!.action!.onClick();
      await waitFor(() => expect(enquiryStands()).not.toBeNull());
      expect(screen.queryByText(words)).toBeNull();
      expect(server.enquiries.map((e) => e.message)).toEqual(["First"]);
      expect(server.log).toEqual([]);
    },
  );

  it("learns at Send of a wait that began after it opened, before the delete goes", async () => {
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    expect(screen.queryByText(RECENT)).toBeNull();
    server.sentToday.add("dv_1");
    pressSend("Again");
    expect(await screen.findByRole("alert")).toHaveTextContent(RECENT);
    expect(server.log).toEqual([]);
    expect(deleteToast()).toBeDefined();
  });

  it("goes by what it read as it opened when Send cannot read it again", async () => {
    server.sentToday.add("dv_1");
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    server.refuseReach = true;
    pressSend("Again");
    expect(await screen.findByRole("alert")).toHaveTextContent(RECENT);
    expect(server.log).toEqual([]);
  });

  it("sends once Send reads that the wait it opened with is over", async () => {
    server.sentToday.add("dv_1");
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    server.sentToday.clear();
    pressSend("Again");
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
  });

  it("says so in a toast, and sends nothing, when the composer was closed at Send", async () => {
    server.sentToday.add("dv_1");
    deleteOneACohostAddedThenBrowse(true);
    await openComposer();
    const landReach = held("reach");
    pressSend("Again");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    landReach();
    await waitFor(() => expect(said().some((words) => RECENT.test(words))).toBe(true));
    expect(server.log).toEqual([]);
  });

  it("keeps the message and the offer when the send that follows a finished delete is refused", async () => {
    server.sentToday.add("dv_1");
    deleteOneACohostAddedThenBrowse(true);
    toast.dismiss(deleteToast()!.id);
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    await settled();
    await openComposer();
    pressSend("Again");
    await waitFor(() => expect(server.log).toEqual(["DELETE", "ENQUIRE"]));
    expect(await screen.findByRole("alert")).toHaveTextContent(RECENT);
    expect(message()).toHaveValue("Again");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Add to wedding" })).toBeEnabled();
  });

  it("adds it to the wedding again, not to the row on its way out", async () => {
    deleteOneACohostAddedThenBrowse();
    fireEvent.click(screen.getByRole("button", { name: "Add to wedding" }));
    await screen.findByRole("button", { name: "Already added to this wedding" });
    const waiting = deleteToast();
    if (waiting) toast.dismiss(waiting.id);
    await waitFor(() => expect(server.log).toContain("DELETE"));
    await settled();
    expect(server.vendors.map((v) => v.id)).toEqual(["ven_band", "ven_new"]);
    expect(server.log).toEqual(["DELETE", "ADD"]);
  });
});

describe("an enquiry deleted from its thread, then its listing", () => {
  const link = { href: "#/w/wed_1/vendors/enquiries", onOpen: () => {} };
  const browseLocked = () =>
    render(() => <DirectoryBrowseView weddingId="wed_1" canEdit enquiriesLink={link} />);
  const enquire = () => screen.findByRole("button", { name: "Enquire with Blue Roses" });

  async function deleteFromThread() {
    server.vendors = [BAND, ROSES];
    server.enquiries = [{ id: "enq_old", vendorId: ROSES.id, message: "First" }];
    setFreshDirectoryPage("wed_1", {
      listings: [{ ...LISTING, inWedding: true, enquired: true }],
      total: 1,
    });
    const inbox = render(() => (
      <EnquiriesView weddingId="wed_1" currency="AUD" canEdit listLocked />
    ));
    fireEvent.click(await screen.findByRole("button", { name: /^Blue Roses/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Delete enquiry/ }), { detail: 1 });
    inbox.unmount();
    server.log = [];
  }

  it("is offered Enquire at once, and Undo takes the offer back", async () => {
    await deleteFromThread();
    browseLocked();
    expect(await enquire()).toBeEnabled();
    expect(screen.queryByText("Enquired")).toBeNull();
    deleteToast()!.action!.onClick();
    expect(await screen.findByText("Enquired")).toBeInTheDocument();
    expect(server.log).toEqual([]);
  });

  it("is still offered Enquire when the page is read while the delete waits", async () => {
    await deleteFromThread();
    invalidateDirectoryPage("wed_1");
    browseLocked();
    expect(await enquire()).toBeEnabled();
    toast.dismiss(deleteToast()!.id);
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    await settled();
    expect(await enquire()).toBeEnabled();
  });

  it("reads as written to again once a co-host has written after the delete", async () => {
    await deleteFromThread();
    toast.dismiss(deleteToast()!.id);
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    await settled();
    server.enquiries = [{ id: "enq_cohost", vendorId: ROSES.id, message: "Theirs" }];
    invalidateDirectoryPage("wed_1");
    browseLocked();
    expect(await screen.findByText("Enquired")).toBeInTheDocument();
  });

  it("does not hide a co-host's later enquiry from the composer", async () => {
    await deleteFromThread();
    toast.dismiss(deleteToast()!.id);
    browseLocked();
    fireEvent.click(await enquire());
    await waitFor(() => expect(server.log).toEqual(["DELETE"]));
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    server.enquiries = [{ id: "enq_cohost", vendorId: ROSES.id, message: "Theirs" }];
    fireEvent.click(await enquire());
    await waitFor(() => expect(enquiryStands()).not.toBeNull());
  });

  it("goes out before a new enquiry, which is the one that stays", async () => {
    await deleteFromThread();
    browseLocked();
    await enquire();
    await openComposer();
    expect(enquiryStands()).toBeNull();
    pressSend("Again");
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    expect(server.log).toEqual(["DELETE", "ENQUIRE"]);
    expect(server.enquiries.map((e) => e.message)).toEqual(["Again"]);
    expect(await screen.findByText("Enquired")).toBeInTheDocument();
  });

  it("can still be taken back when a new one must wait", async () => {
    server.sentToday.add("dv_1");
    await deleteFromThread();
    browseLocked();
    await enquire();
    await openComposer();
    pressSend("Again");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^It's too soon to write/);
    expect(server.log).toEqual([]);
    deleteToast()!.action!.onClick();
    await waitFor(() => expect(enquiryStands()).not.toBeNull());
  });

  it("stays written to when the delete is refused", async () => {
    server.refuseDelete = true;
    await deleteFromThread();
    browseLocked();
    await enquire();
    toast.dismiss(deleteToast()!.id);
    expect(await screen.findByText("Enquired")).toBeInTheDocument();
    expect(said()).toContain(
      "Couldn't delete your enquiry with “Blue Roses”. It is back in Enquiries.",
    );
  });
});

describe("an enquiry sent from My vendors", () => {
  it("marks its listing as written to, with no new read", async () => {
    server.vendors = [ROSES];
    setCachedVendors("wed_1", server.vendors);
    setFreshDirectoryPage("wed_1", { listings: [{ ...LISTING, inWedding: true }], total: 1 });
    const mine = render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
    openVendor("Blue Roses");
    fireEvent.click(screen.getByRole("button", { name: /^Enquire/ }));
    await settled();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    mine.unmount();
    authFetch.mockClear();
    render(() => (
      <DirectoryBrowseView
        weddingId="wed_1"
        canEdit={true}
        enquiriesLink={{ href: "#/w/wed_1/vendors/enquiries", onOpen: () => {} }}
      />
    ));
    expect(screen.getByText("Enquired")).toBeInTheDocument();
    expect(authFetch).not.toHaveBeenCalled();
  });
});

describe("Browse after an enquiry", () => {
  const added = () => screen.queryByRole("button", { name: "Already added to this wedding" });
  const offered = () => screen.queryByRole("button", { name: "Add to wedding" });

  beforeEach(() => {
    setCachedVendors("wed_1", server.vendors);
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
  });

  it("says the vendor is added, there and when it is opened again", async () => {
    const first = browse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    await waitFor(() => expect(added()).toBeInTheDocument());
    expect(offered()).toBeNull();
    first.unmount();
    browse();
    expect(added()).toBeInTheDocument();
    expect(offered()).toBeNull();
  });

  it("says so when the composer was closed while it sent", async () => {
    const release = held("send");
    browse();
    await openComposer();
    pressSend();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(added()).toBeNull();
    release();
    await waitFor(() => expect(added()).toBeInTheDocument());
  });

  it("offers to move a co-host's enquiry that Send found", async () => {
    server.second = "can_move";
    browse();
    await openComposer();
    server.enquiries = [{ id: "enq_cohost", vendorId: "ven_new", message: "Theirs" }];
    pressSend();
    expect(await screen.findByText(/Send moves your first message/)).toBeInTheDocument();
    expect(said()).toEqual([]);
  });

  it("goes on offering a vendor whose enquiry was refused", async () => {
    server.refuseSend = true;
    browse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toHaveLength(1));
    expect(said()[0]).toMatch(/can't take enquiries/);
    expect(added()).toBeNull();
    expect(offered()).toBeEnabled();
  });

  it("puts focus on the card when the button that opened the composer has gone", async () => {
    browse();
    screen.getByRole("button", { name: "Enquire with Blue Roses" }).focus();
    await openComposer();
    pressSend();
    await waitFor(() => expect(added()).toBeInTheDocument());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "View" })).toHaveFocus();
  });
});

describe("Browse after an add", () => {
  it("puts focus on the card when the pressed button has gone", async () => {
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
    browse();
    const add = screen.getByRole("button", { name: "Add to wedding" });
    add.focus();
    fireEvent.click(add);
    await screen.findByRole("button", { name: "Already added to this wedding" });
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toHaveFocus());
  });

  it("keeps focus in the listing's dialog when the add was pressed there", async () => {
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
    browse();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Blue Roses" }));
    const add = dialog.getByRole("button", { name: "Add to wedding" });
    add.focus();
    fireEvent.click(add);
    await dialog.findByRole("button", { name: "Already added to this wedding" });
    await waitFor(() => expect(dialog.getByRole("button", { name: "Close" })).toHaveFocus());
  });

  it("leaves focus where the couple have moved it meanwhile", async () => {
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
    browse();
    fireEvent.click(screen.getByRole("button", { name: "Add to wedding" }));
    screen.getByLabelText("Keyword").focus();
    await screen.findByRole("button", { name: "Already added to this wedding" });
    await settled();
    expect(screen.getByLabelText("Keyword")).toHaveFocus();
  });
});

describe("the Enquiries list, read before an enquiry was sent", () => {
  const inbox = () =>
    render(() => <EnquiriesView weddingId="wed_1" currency="AUD" canEdit={true} />);
  const listed = (name: RegExp) => screen.queryByRole("button", { name });
  const BAND_ENQUIRY = { id: "enq_band", vendorId: BAND.id, message: "Hi" };

  beforeEach(() => {
    setCachedVendors("wed_1", server.vendors);
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
    server.enquiries = [];
  });

  it("holds the new enquiry when the first read lands after it", async () => {
    const release = held("inbox");
    inbox().unmount();
    server.hold.inbox = undefined;
    const browsing = browse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    release();
    await settled();
    browsing.unmount();
    inbox();
    await waitFor(() => expect(listed(/Blue Roses/)).toBeInTheDocument());
  });

  it("holds it when a second read lands after it", async () => {
    setCachedEnquiries("wed_1", [inboxRow(BAND_ENQUIRY)]);
    invalidateEnquiries("wed_1");
    const release = held("inbox");
    inbox().unmount();
    server.hold.inbox = undefined;
    const browsing = browse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    release();
    await settled();
    browsing.unmount();
    inbox();
    await waitFor(() => expect(listed(/Blue Roses/)).toBeInTheDocument());
  });

  it.each([
    ["the enquiry is sent", false],
    ["a co-host's enquiry is found", true],
  ])("shows it, and does not load for ever, when open as %s", async (_label, cohost) => {
    const send = held("send");
    const browsing = browse();
    await openComposer();
    pressSend();
    await waitFor(() => expect(server.log).toContain("ENQUIRE"));
    browsing.unmount();
    const release = held("inbox");
    inbox();
    await waitFor(() => expect(server.log).toContain("INBOX"));
    server.hold.inbox = undefined;
    if (cohost) server.enquiries = [{ id: "enq_cohost", vendorId: "ven_new", message: "Theirs" }];
    send();
    await waitFor(() => expect(said()).toHaveLength(1));
    release();
    await waitFor(() => expect(listed(/Blue Roses/)).toBeInTheDocument());
  });

  it("asks nothing more of a wedding that was closed as it read", async () => {
    const release = held("inbox");
    inbox();
    closeWeddingScope("wed_1");
    invalidateEnquiries("wed_1");
    release();
    await settled();
    expect(server.log).toEqual(["INBOX"]);
  });
});

describe("the rail's services to book", () => {
  const count = (name: string) =>
    within(screen.getAllByRole("navigation")[0]!).queryByRole("button", { name });

  const openWedding = async () => {
    render(() => (
      <ModuleShell
        weddingId="wed_1"
        weddingName="R & V"
        weddingSlug="r-and-v"
        callerRole="owner"
        canManage={true}
        canEdit={true}
        module="vendors"
        sub="browse"
        onModule={() => {}}
        onSub={() => {}}
        tier="crimson"
        entitlements={[]}
        guestCap={100}
      />
    ));
    await screen.findByRole("button", { name: "Enquire with Blue Roses" });
  };

  it("counts a vendor an enquiry added", async () => {
    await openWedding();
    await waitFor(() => expect(count("Vendors, 1 service to book")).toBeTruthy());
    await openComposer();
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    await waitFor(() => expect(count("Vendors, 2 services to book")).toBeTruthy());
  });

  it("counts a vendor added with an answer that carries no row", async () => {
    server.addedWithoutRow = true;
    await openWedding();
    await waitFor(() => expect(count("Vendors, 1 service to book")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Add to wedding" }));
    await waitFor(() => expect(count("Vendors, 2 services to book")).toBeTruthy());
  });

  it.each([
    [
      "an enquiry",
      async () => {
        await openComposer();
        pressSend();
      },
    ],
    ["an add", async () => fireEvent.click(screen.getByRole("button", { name: "Add to wedding" }))],
  ])("does not keep a list that was read before %s added one", async (_label, act) => {
    const release = held("list");
    await openWedding();
    server.hold.list = undefined;
    await act();
    await waitFor(() => expect(server.vendors).toHaveLength(2));
    await settled();
    release();
    await waitFor(() => expect(count("Vendors, 2 services to book")).toBeTruthy());
    await settled();
    expect(count("Vendors, 2 services to book")).toBeTruthy();
  });

  it("asks for sign-in when the session ended before the list was read again", async () => {
    await openWedding();
    await waitFor(() => expect(count("Vendors, 1 service to book")).toBeTruthy());
    await openComposer();
    server.listStatus = 401;
    pressSend();
    await waitFor(() => expect(said()).toContain("Enquiry sent"));
    await waitFor(() => expect(redirect).toHaveBeenCalled());
  });

  it("asks for sign-in when the list cannot be sent for because the session ended", async () => {
    await openWedding();
    await waitFor(() => expect(count("Vendors, 1 service to book")).toBeTruthy());
    await openComposer();
    server.listExpired = true;
    pressSend();
    await waitFor(() => expect(redirect).toHaveBeenCalled());
  });

  it("shows no count, rather than the old one, when the list cannot be read again", async () => {
    await openWedding();
    await waitFor(() => expect(count("Vendors, 1 service to book")).toBeTruthy());
    await openComposer();
    server.listStatus = 500;
    pressSend();
    await waitFor(() => expect(count("Vendors")).toBeTruthy());
    await settled();
    expect(said()).toEqual(["Enquiry sent"]);
    expect(redirect).not.toHaveBeenCalled();
  });
});
