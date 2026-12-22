import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetSettingsCache, setFreshSettings } from "../../src/lib/settings-store";
import {
  __resetVendorsCache,
  invalidateVendors,
  setCachedVendors,
  type VendorRow,
} from "../../src/lib/vendors-store";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const FLORIST: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Bower & Bloom",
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
};

type Answer = (res: Response) => void;
let server: VendorRow;
let held: { reads: Answer[] | null; writes: Answer[] | null };

const sent = (method: string) =>
  authFetch.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([, init]) => (init.body ? JSON.parse(init.body) : null));
const reads = () => authFetch.mock.calls.filter(([, init]) => init?.method === undefined);
const hold = (queue: Answer[]) => new Promise<Response>((resolve) => queue.push(resolve));

beforeEach(() => {
  __resetVendorsCache();
  __resetSettingsCache();
  server = FLORIST;
  held = { reads: null, writes: null };
  setFreshSettings("wed_1", {
    id: "wed_1",
    slug: "r-and-v",
    displayName: "R & V",
    weddingDate: null,
    guestCountEstimate: null,
    currency: "AUD",
    budgetTotalMinor: null,
    rsvpDeadline: null,
    rsvpDeadlineTimezone: null,
  });
  setCachedVendors("wed_1", [FLORIST]);
  authFetch.mockReset();
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === undefined)
      return held.reads ? hold(held.reads) : Response.json({ vendors: [server] });
    if (held.writes) return hold(held.writes);
    server = { ...server, ...JSON.parse(String(init.body)) };
    return Response.json({ vendor: server });
  });
});

afterEach(() => {
  cleanup();
  resetToasts();
});

const mount = () => render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
const editButton = () => screen.getByRole("button", { name: `Edit ${FLORIST.name}` });
const theForm = () => screen.getByRole("form", { name: `Edit ${FLORIST.name}` });
const inForm = (name: string) => within(theForm()).getByRole("button", { name });
const field = (label: RegExp) => within(theForm()).getByLabelText<HTMLInputElement>(label);
const typePhone = (value: string) => fireEvent.input(field(/^phone/i), { target: { value } });
const status = () => screen.getByLabelText<HTMLSelectElement>(`Status for ${FLORIST.name}`);
const choose = (value: string) => fireEvent.change(status(), { target: { value } });
const answered = (over: Partial<VendorRow>) => Response.json({ vendor: { ...FLORIST, ...over } });
const settled = () => new Promise((done) => setTimeout(done, 20));

describe("a vendor's writes", () => {
  it("opens empty where the vendor holds nothing, and saves no blanks", async () => {
    mount();
    fireEvent.click(editButton());
    for (const label of [/^contact/i, /^email/i, /^phone/i, /^notes/i])
      expect(field(label)).toHaveValue("");
    for (const label of [/^contact/i, /^email/i, /^notes/i])
      fireEvent.input(field(label), { target: { value: "  " } });
    typePhone("0400 999 999");
    fireEvent.click(inForm("Save"));
    await waitFor(() => expect(sent("PATCH")).toEqual([{ phone: "0400 999 999" }]));
  });

  it("holds Cancel and Edit until a save is answered, so a refusal has a form to show in", async () => {
    held.writes = [];
    mount();
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    fireEvent.click(inForm("Save"));
    await within(theForm()).findByRole("button", { name: "Saving…" });
    fireEvent.click(inForm("Cancel"));
    fireEvent.click(editButton());
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
    expect(inForm("Cancel")).toHaveAttribute("aria-disabled", "true");
    expect(editButton()).toHaveAttribute("aria-disabled", "true");

    held.writes[0]!(new Response("{}", { status: 404 }));
    expect(
      await within(theForm()).findByText("Someone else on the wedding removed this vendor."),
    ).toBeInTheDocument();
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
    fireEvent.click(inForm("Cancel"));
    expect(screen.queryByRole("form", { name: `Edit ${FLORIST.name}` })).not.toBeInTheDocument();
  });

  it("keeps a saved detail when a read that was out before it lands after", async () => {
    held.reads = [];
    invalidateVendors("wed_1");
    mount();
    await waitFor(() => expect(reads()).toHaveLength(1));
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    fireEvent.click(inForm("Save"));
    await waitFor(() => expect(reads()).toHaveLength(2));
    held.reads[0]!(Response.json({ vendors: [FLORIST] }));
    await settled();
    expect(editButton().closest("li")).toHaveTextContent("0400 999 999");
    held.reads[1]!(Response.json({ vendors: [server] }));
    await settled();
    expect(editButton().closest("li")).toHaveTextContent("0400 999 999");
  });

  it("keeps an added vendor when the first read was out before it", async () => {
    __resetVendorsCache();
    held.reads = [];
    mount();
    const added = { ...FLORIST, id: "ven_2", name: "Kyoto Lanterns" };
    held.writes = [];
    fireEvent.input(screen.getByLabelText("Vendor name"), { target: { value: added.name } });
    fireEvent.click(screen.getByRole("button", { name: "Add vendor" }));
    await waitFor(() => expect(sent("POST")).toHaveLength(1));
    held.writes[0]!(Response.json({ vendor: added }));
    await waitFor(() => expect(reads()).toHaveLength(2));
    held.reads[0]!(Response.json({ vendors: [FLORIST] }));
    held.reads[1]!(Response.json({ vendors: [FLORIST, added] }));
    expect(await screen.findByText("Kyoto Lanterns")).toBeInTheDocument();
  });

  it("sends one status at a time, and shows the last one chosen throughout", async () => {
    held.writes = [];
    mount();
    choose("contacted");
    choose("booked");
    await settled();
    expect(sent("PATCH")).toEqual([{ status: "contacted" }]);
    held.writes[0]!(answered({ status: "contacted" }));
    await waitFor(() =>
      expect(sent("PATCH")).toEqual([{ status: "contacted" }, { status: "booked" }]),
    );
    expect(status()).toHaveValue("booked");
    held.writes[1]!(answered({ status: "booked" }));
    await settled();
    expect(status()).toHaveValue("booked");
  });

  it("says nothing of a refused status once another has been chosen", async () => {
    held.writes = [];
    mount();
    choose("contacted");
    choose("booked");
    held.writes[0]!(new Response("{}", { status: 500 }));
    await waitFor(() => expect(sent("PATCH")).toHaveLength(2));
    held.writes[1]!(answered({ status: "booked" }));
    await settled();
    expect(status()).toHaveValue("booked");
    expect(screen.queryByText("Couldn't update that vendor.")).not.toBeInTheDocument();
  });

  it("puts the stored status back when the only change is refused", async () => {
    held.writes = [];
    mount();
    choose("booked");
    held.writes[0]!(new Response("{}", { status: 500 }));
    expect(await screen.findByText("Couldn't update that vendor.")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveValue("researching"));
  });

  it("counts a vendor a co-host has already deleted as deleted", async () => {
    held.writes = [];
    mount();
    fireEvent.click(screen.getByRole("button", { name: `Delete ${FLORIST.name}` }), { detail: 1 });
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(held.writes).toHaveLength(1));
    held.writes[0]!(new Response("{}", { status: 404 }));
    await settled();
    expect(screen.queryByText(FLORIST.name)).not.toBeInTheDocument();
    expect(screen.queryByText("Couldn't delete that vendor.")).not.toBeInTheDocument();
    expect(reads()).toHaveLength(0);
  });
});

describe("the listing form in a vendor's row", () => {
  const listing = () => screen.getByRole("button", { name: `List ${FLORIST.name} in directory` });

  it("says whether it is open, and hands focus back to its link", () => {
    mount();
    expect(listing()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(listing());
    expect(listing()).toHaveAttribute("aria-expanded", "true");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(listing()).toHaveAttribute("aria-expanded", "false");
    expect(listing()).toHaveFocus();
  });
});
