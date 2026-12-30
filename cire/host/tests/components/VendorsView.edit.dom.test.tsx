import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetSettingsCache,
  setFreshSettings,
  type WeddingSettings,
} from "../../src/lib/settings-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor, vendorDetails } from "../test-support/vendor-page";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => redirectToLogin(),
}));

const FLORIST: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Bower & Bloom",
  category: "florals",
  status: "researching",
  contactName: "Jo Park",
  email: "jo@bower.test",
  phone: "0400 000 001",
  notes: "Peonies in October",
  quotedMinor: 480_000,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

const settings = (currency: string): WeddingSettings => ({
  id: "wed_1",
  slug: "r-and-v",
  displayName: "R & V",
  weddingMonth: null,
  guestCountEstimate: null,
  currency,
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
});

let stored: VendorRow;
let serverCurrency: string;
let answerPatch: (() => Promise<Response>) | null;

const patches = () =>
  authFetch.mock.calls
    .filter(([, init]) => init?.method === "PATCH")
    .map(([, init]) => JSON.parse(init.body));
const reads = () => authFetch.mock.calls.filter(([, init]) => init?.method === undefined);

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  __resetSettingsCache();
  stored = { ...FLORIST };
  serverCurrency = "AUD";
  answerPatch = null;
  setFreshSettings("wed_1", settings("AUD"));
  setCachedVendors("wed_1", [stored]);
  redirectToLogin.mockReset();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      if (answerPatch) return answerPatch();
      stored = { ...stored, ...JSON.parse(String(init.body)) };
      return Response.json({ vendor: stored });
    }
    if (init?.method === "POST")
      return Response.json({ vendor: { ...FLORIST, id: "new", ...JSON.parse(String(init.body)) } });
    if (url.endsWith("/settings")) return Response.json({ wedding: settings(serverCurrency) });
    return Response.json({ vendors: [stored] });
  });
});

afterEach(() => {
  cleanup();
  resetToasts();
  vi.useRealTimers();
});

const mount = (currency: string | null = "AUD", canEdit = true) => {
  render(() => <VendorsView weddingId="wed_1" currency={currency} canEdit={canEdit} />);
  openVendor(FLORIST.name);
};
const editButton = () => screen.getByRole("button", { name: `Edit ${FLORIST.name}` });
const theForm = () => screen.getByRole("form", { name: `Edit ${FLORIST.name}` });
const formOpen = () => screen.queryByRole("form", { name: `Edit ${FLORIST.name}` }) !== null;
const field = (label: RegExp) =>
  within(theForm()).getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
const type = (label: RegExp, value: string) => fireEvent.input(field(label), { target: { value } });
const save = () => fireEvent.click(within(theForm()).getByRole("button", { name: "Save" }));
const closed = () => waitFor(() => expect(formOpen()).toBe(false));
const theRow = () => vendorDetails();

describe("editing a vendor", () => {
  it("offers no viewer an edit, and shows them the notes", () => {
    mount("AUD", false);
    expect(within(theRow()).getByText("Peonies in October")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^edit/i })).not.toBeInTheDocument();
  });

  it("opens on what the vendor holds", () => {
    mount();
    fireEvent.click(editButton());
    expect(editButton()).toHaveAttribute("aria-expanded", "true");
    expect(field(/^vendor name/i)).toHaveValue("Bower & Bloom");
    expect(field(/^service/i)).toHaveValue("florals");
    expect(field(/^contact/i)).toHaveValue("Jo Park");
    expect(field(/^email/i)).toHaveValue("jo@bower.test");
    expect(field(/^phone/i)).toHaveValue("0400 000 001");
    expect(field(/^quote/i)).toHaveValue(4800);
    expect(field(/^notes/i)).toHaveValue("Peonies in October");
  });

  it("sends the changed field alone, and shows the answer without reading the list again", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, " 0400 999 999 ");
    save();
    await closed();
    expect(patches()).toEqual([{ phone: "0400 999 999" }]);
    expect(theRow()).toHaveTextContent("0400 999 999");
    expect(reads()).toEqual([]);
  });

  it("sends every field that changed", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^vendor name/i, "Bower");
    fireEvent.change(field(/^service/i), { target: { value: "venue" } });
    type(/^contact/i, "Sam");
    type(/^email/i, "sam@bower.test");
    type(/^quote/i, "5000.50");
    type(/^notes/i, "Dahlias");
    save();
    await waitFor(() =>
      expect(patches()).toEqual([
        {
          name: "Bower",
          category: "venue",
          contactName: "Sam",
          email: "sam@bower.test",
          notes: "Dahlias",
          quotedMinor: 500_050,
        },
      ]),
    );
    expect(await within(theRow()).findByText("Dahlias")).toBeInTheDocument();
  });

  it("sends null for each optional field that was cleared", async () => {
    mount();
    fireEvent.click(editButton());
    for (const label of [/^contact/i, /^email/i, /^phone/i, /^quote/i, /^notes/i]) type(label, "");
    save();
    await closed();
    expect(patches()).toEqual([
      { contactName: null, email: null, phone: null, notes: null, quotedMinor: null },
    ]);
    expect(theRow()).not.toHaveTextContent(/Jo Park|Peonies|4,800/);
  });

  it("does not put back a quote the vendor has changed since the form opened", async () => {
    mount();
    fireEvent.click(editButton());
    stored = { ...stored, quotedMinor: 520_000 };
    type(/^notes/i, "Rang on Tuesday");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Rang on Tuesday" }]);
    expect(theRow()).toHaveTextContent("5,200");
  });

  it("sends nothing when nothing changed, a field typed back included", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^quote/i, "1");
    type(/^quote/i, "4800");
    type(/^phone/i, "0400 000 001 ");
    save();
    await closed();
    expect(patches()).toEqual([]);
  });

  it("refuses a blank name and keeps the form", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^vendor name/i, "  ");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent("A vendor needs a name.");
    expect(patches()).toEqual([]);
  });

  it("refuses a name or notes past what cire-api takes, and says by how much", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^notes/i, "n".repeat(2003));
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "These notes are 3 characters too long.",
    );
    type(/^notes/i, "n");
    type(/^vendor name/i, "n".repeat(201));
    save();
    await waitFor(() =>
      expect(within(theForm()).getByRole("alert")).toHaveTextContent(
        "That name is 1 character too long.",
      ),
    );
    expect(patches()).toEqual([]);
  });

  it("fills in and stores a yen quote in whole yen", async () => {
    stored = { ...FLORIST, quotedMinor: 50_000 };
    setCachedVendors("wed_1", [stored]);
    serverCurrency = "JPY";
    setFreshSettings("wed_1", settings("JPY"));
    mount("JPY");
    fireEvent.click(editButton());
    expect(field(/^quote/i)).toHaveValue(50_000);
    type(/^quote/i, "60000");
    save();
    await closed();
    expect(patches()).toEqual([{ quotedMinor: 60_000 }]);
  });

  it("refuses a quote typed before a co-host changed the currency, then takes it once checked", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
    serverCurrency = "JPY";
    mount();
    fireEvent.click(editButton());
    type(/^quote/i, "5000");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Your wedding's currency is now JPY. Check the quote, then save.",
    );
    expect(patches()).toEqual([]);
    expect(field(/^quote/i)).toHaveValue(5000);
    save();
    await closed();
    expect(patches()).toEqual([{ quotedMinor: 5000 }]);
  });

  it("holds the quote until the currency is known, and saves the rest", async () => {
    mount(null);
    fireEvent.click(editButton());
    expect(field(/^quote/i)).toBeDisabled();
    expect((field(/^quote/i) as HTMLInputElement).value).toBe("");
    type(/^contact/i, "Sam");
    save();
    await closed();
    expect(patches()).toEqual([{ contactName: "Sam" }]);
  });

  it("fills the quote in once the currency arrives", () => {
    const [currency, setCurrency] = createSignal<string | null>(null);
    render(() => <VendorsView weddingId="wed_1" currency={currency()} canEdit={true} />);
    openVendor(FLORIST.name);
    fireEvent.click(editButton());
    setCurrency("AUD");
    return waitFor(() => {
      expect(field(/^quote/i)).toBeEnabled();
      expect(field(/^quote/i)).toHaveValue(4800);
    });
  });

  it("keeps the form and its words when the save is refused, then saves them", async () => {
    answerPatch = async () => new Response("{}", { status: 500 });
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    save();
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Couldn't save those changes. Try again.",
    );
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
    expect(theRow()).toHaveTextContent("0400 000 001");
    answerPatch = null;
    save();
    await closed();
    expect(theRow()).toHaveTextContent("0400 999 999");
  });

  it("takes no typing and no second press while the save is out", async () => {
    let answer: (res: Response) => void = () => {};
    answerPatch = () => new Promise((resolve) => (answer = resolve));
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    save();
    const saving = await within(theForm()).findByRole("button", { name: "Saving…" });
    expect(saving).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(saving);
    expect(field(/^phone/i)).toHaveAttribute("readonly");
    await waitFor(() => expect(patches()).toHaveLength(1));
    answer(Response.json({ vendor: { ...FLORIST, phone: "0400 999 999" } }));
    await closed();
    expect(patches()).toHaveLength(1);
  });

  it("keeps the open form when the vendor's status changes", async () => {
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    fireEvent.change(screen.getByLabelText(`Status for ${FLORIST.name}`), {
      target: { value: "quoted" },
    });
    await waitFor(() => expect(stored.status).toBe("quoted"));
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
    save();
    await closed();
    expect(patches()).toEqual([{ status: "quoted" }, { phone: "0400 999 999" }]);
  });

  it("sends a status still on its way first, so no late answer puts old values back", async () => {
    let answerStatus: (res: Response) => void = () => {};
    answerPatch = () => new Promise((resolve) => (answerStatus = resolve));
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    fireEvent.change(screen.getByLabelText(`Status for ${FLORIST.name}`), {
      target: { value: "contacted" },
    });
    await waitFor(() => expect(patches()).toHaveLength(1));
    save();
    await within(theForm()).findByRole("button", { name: "Saving…" });
    expect(screen.getByLabelText(`Status for ${FLORIST.name}`)).toBeDisabled();
    expect(patches()).toEqual([{ status: "contacted" }]);
    answerPatch = null;
    stored = { ...stored, status: "contacted" };
    answerStatus(Response.json({ vendor: stored }));
    await closed();
    expect(patches()).toEqual([{ status: "contacted" }, { phone: "0400 999 999" }]);
    expect(theRow()).toHaveTextContent("0400 999 999");
  });

  it("saves another field past a stored email that is no address, and refuses a new one", async () => {
    stored = { ...FLORIST, email: "ask at the shop" };
    setCachedVendors("wed_1", [stored]);
    mount();
    fireEvent.click(editButton());
    type(/^email/i, "jo at bower");
    save();
    await new Promise((done) => setTimeout(done, 20));
    expect(patches()).toEqual([]);
    type(/^email/i, "ask at the shop");
    type(/^phone/i, "0400 999 999");
    save();
    await closed();
    expect(patches()).toEqual([{ phone: "0400 999 999" }]);
  });

  it("names the vendor in a toast when a save is refused after another was opened", async () => {
    const other = { ...FLORIST, id: "ven_2", name: "Fern" };
    setCachedVendors("wed_1", [stored, other]);
    let refuse: (res: Response) => void = () => {};
    answerPatch = () => new Promise((resolve) => (refuse = resolve));
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    save();
    await waitFor(() => expect(patches()).toHaveLength(1));
    openVendor(other.name);
    refuse(new Response("{}", { status: 500 }));
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual([
        `${FLORIST.name}: Couldn't save those changes. Try again.`,
      ]),
    );
    openVendor(FLORIST.name);
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
  });

  it("goes to sign in when the session has ended", async () => {
    answerPatch = async () => new Response("{}", { status: 401 });
    mount();
    fireEvent.click(editButton());
    type(/^phone/i, "0400 999 999");
    save();
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(within(theForm()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hands focus back to Edit after Save and after Cancel", async () => {
    mount();
    fireEvent.click(editButton());
    field(/^phone/i).focus();
    type(/^phone/i, "0400 999 999");
    save();
    await closed();
    expect(editButton()).toHaveFocus();

    fireEvent.click(editButton());
    field(/^phone/i).focus();
    type(/^phone/i, "typed and dropped");
    fireEvent.click(within(theForm()).getByRole("button", { name: "Cancel" }));
    await closed();
    expect(editButton()).toHaveFocus();
    expect(patches()).toHaveLength(1);

    fireEvent.click(editButton());
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
  });
});
