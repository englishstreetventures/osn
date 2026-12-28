import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetDirectoryCache,
  type BrowseListing,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetEnquiriesCache,
  enquiriesAccessor,
  ensureEnquiriesLoaded,
  type EnquiryListItem,
  setCachedEnquiries,
} from "../../src/lib/enquiries-store";
import {
  __resetVendorsCache,
  ensureVendors,
  invalidateVendors,
  setCachedVendors,
  vendorCount,
  type VendorRow,
  vendorsAccessor,
} from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const vendor = (id: string, name: string, directoryVendorId: string | null): VendorRow => ({
  id,
  weddingId: "wed_1",
  directoryVendorId,
  name,
  category: "florals",
  status: "researching",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
});

const enquiry = (id: string, vendorId: string): EnquiryListItem => ({
  id,
  weddingId: "wed_1",
  directoryVendorId: `dv_${vendorId}`,
  vendorId,
  zapChatId: null,
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open",
  createdBy: "p_1",
  quotedMinor: null,
  lastMessageAt: 1,
  createdAt: 1,
  updatedAt: 1,
  vendorName: vendorId,
  category: "florals",
});

const LISTING: BrowseListing = {
  id: "dv_a",
  name: "Bower's listing",
  description: null,
  categories: ["florals"],
  locationText: null,
  priceBand: null,
  priceMinMinor: null,
  priceMaxMinor: null,
  website: null,
  instagram: null,
  inWedding: true,
};

let server: VendorRow[];
let refuse: boolean;
const deletes = () => authFetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
const listed = () => vendorsAccessor("wed_1")()?.map((v) => v.id);
const inbox = () => enquiriesAccessor("wed_1")()?.map((e) => e.id);
const messages = () => toasts().map((t) => t.message);
const press = (name: string) => {
  openVendor(name);
  fireEvent.click(screen.getByRole("button", { name: `Delete ${name}` }), { detail: 1 });
};
const undo = () =>
  toasts()
    .find((t) => String(t.message).startsWith("Deleted"))!
    .action!.onClick();
const settled = () => new Promise((done) => setTimeout(done, 20));

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  __resetEnquiriesCache();
  __resetDirectoryCache();
  refuse = false;
  server = [vendor("a", "Bower", "dv_a"), vendor("b", "Kyoto Lanterns", null)];
  setCachedVendors("wed_1", server);
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/budget")) return Response.json(NO_BUDGET);
    if (init?.method !== "DELETE") return Response.json({ vendors: server });
    if (refuse) return new Response("{}", { status: 500 });
    server = server.filter((v) => !url.endsWith(`/${v.id}`));
    return Response.json({ ok: true });
  });
  render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
});

afterEach(() => {
  resetToasts();
  cleanup();
});

describe("deleting a vendor", () => {
  it("sends nothing while its toast is up, keeps the row out of a read, and Undo puts it back", async () => {
    press("Bower");
    expect(screen.queryByText("Bower")).not.toBeInTheDocument();

    invalidateVendors("wed_1");
    await ensureVendors("wed_1", authFetch);
    expect(listed()).toEqual(["b"]);
    expect(vendorCount("wed_1")).toBe(1);

    undo();
    expect(await screen.findByText("Bower")).toBeInTheDocument();
    expect(listed()!.toSorted()).toEqual(["a", "b"]);
    await settled();
    expect(deletes()).toEqual([]);
  });

  it("sends the DELETE once its toast has gone", async () => {
    press("Bower");
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(deletes()[0]![0]).toMatch(/\/weddings\/wed_1\/vendors\/a$/);
    await settled();
    expect(listed()).toEqual(["b"]);
  });

  it("sends both DELETEs when a second vendor goes while the first waits", async () => {
    press("Bower");
    press("Kyoto Lanterns");
    for (const { id } of toasts()) toast.dismiss(id);
    await waitFor(() => expect(deletes()).toHaveLength(2));
    expect(deletes().map(([url]) => String(url).split("/").at(-1))).toEqual(["a", "b"]);
  });

  it("names the enquiry it knows of", () => {
    setCachedEnquiries("wed_1", [enquiry("enq_a", "a"), enquiry("enq_z", "z")]);
    press("Bower");
    expect(messages()).toEqual(["Deleted “Bower” and its enquiry"]);
  });

  it.each(["Bower", "Kyoto Lanterns"])(
    "says an enquiry with %s would go, when it cannot tell",
    (name) => {
      setCachedEnquiries("wed_1", [enquiry("enq_z", "z")]);
      press(name);
      expect(messages()).toEqual([`Deleted “${name}”. Any enquiry with them goes too.`]);
    },
  );

  it("takes the enquiry out of the inbox with the vendor, and Undo brings it back", async () => {
    setCachedEnquiries("wed_1", [enquiry("enq_a", "a"), enquiry("enq_z", "z")]);
    press("Bower");
    expect(inbox()).toEqual(["enq_z"]);
    undo();
    expect(inbox()).toEqual(["enq_a", "enq_z"]);
  });

  it("keeps both out of reads that were out when the DELETE went and land after it", async () => {
    let answerInbox: (rows: EnquiryListItem[]) => void = () => {};
    let answerList: (res: Response) => void = () => {};
    const inboxRead = ensureEnquiriesLoaded("wed_1", () =>
      new Promise<EnquiryListItem[]>((resolve) => (answerInbox = resolve)).then((enquiries) => ({
        enquiries,
        nextCursor: null,
      })),
    );
    invalidateVendors("wed_1");
    const listRead = ensureVendors(
      "wed_1",
      () => new Promise<Response>((resolve) => (answerList = resolve)),
    );
    const before = [...server];
    press("Bower");
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(deletes()).toHaveLength(1));
    await settled();
    answerInbox([enquiry("enq_a", "a"), enquiry("enq_z", "z")]);
    answerList(Response.json({ vendors: before }));
    await Promise.all([inboxRead, listRead]);
    expect(inbox()).toEqual(["enq_z"]);
    expect(listed()).toEqual(["b"]);
  });

  it("brings an open edit back with the row, its words kept", async () => {
    openVendor("Bower");
    fireEvent.click(screen.getByRole("button", { name: "Edit Bower" }));
    const phone = () =>
      within(screen.getByRole("form", { name: "Edit Bower" })).getByLabelText(/^phone/i);
    fireEvent.input(phone(), { target: { value: "0400 999 999" } });
    press("Bower");
    undo();
    await screen.findByRole("button", { name: "Bower" });
    openVendor("Bower");
    expect(phone()).toHaveValue("0400 999 999");
  });

  it("lets a mounted Browse offer the listing again once its vendor has gone", async () => {
    setFreshDirectoryPage("wed_1", { listings: [LISTING], total: 1 });
    render(() => <DirectoryBrowseView weddingId="wed_1" canEdit={true} />);
    expect(screen.getByRole("button", { name: "Already added to this wedding" })).toBeDisabled();
    press("Bower");
    expect(screen.queryByRole("button", { name: "Add to wedding" })).not.toBeInTheDocument();
    toast.dismiss(toasts()[0]!.id);
    expect(await screen.findByRole("button", { name: "Add to wedding" })).toBeEnabled();
  });

  it("puts the row back and says so when the server refuses", async () => {
    refuse = true;
    press("Bower");
    toast.dismiss(toasts()[0]!.id);
    expect(await screen.findByText("Couldn't delete that vendor.")).toBeInTheDocument();
    expect(await screen.findByText("Bower")).toBeInTheDocument();
  });

  it("says so in a toast when the server refuses after My vendors has been left", async () => {
    refuse = true;
    press("Bower");
    cleanup();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() =>
      expect(messages()).toContain("Couldn't delete “Bower”. It is back in My vendors."),
    );
    expect(listed()).toEqual(["a", "b"]);
  });
});
