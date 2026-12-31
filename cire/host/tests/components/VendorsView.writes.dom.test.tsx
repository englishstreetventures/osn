import { AuthExpiredError } from "@shared/rp-auth";
import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetSettingsCache, setFreshSettings } from "../../src/lib/settings-store";
import {
  __resetVendorsCache,
  ensureVendors,
  invalidateVendors,
  setCachedVendors,
  type VendorRow,
} from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import {
  openAddVendor,
  openVendor,
  sendNewVendor,
  vendorDetails,
} from "../test-support/vendor-page";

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
const hold = (queue: Answer[], signal?: AbortSignal | null) =>
  new Promise<Response>((resolve, reject) => {
    queue.push(resolve);
    signal?.addEventListener("abort", () => reject(signal.reason));
  });

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  __resetSettingsCache();
  server = FLORIST;
  held = { reads: null, writes: null };
  setFreshSettings("wed_1", {
    id: "wed_1",
    slug: "r-and-v",
    displayName: "R & V",
    weddingMonth: null,
    guestCountEstimate: null,
    currency: "AUD",
    budgetTotalMinor: null,
    rsvpDeadline: null,
    rsvpDeadlineTimezone: null,
  });
  setCachedVendors("wed_1", [FLORIST]);
  redirectToLogin.mockReset();
  authFetch.mockReset();
  authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === undefined)
      return held.reads ? hold(held.reads) : Response.json({ vendors: [server] });
    if (held.writes) return hold(held.writes, init.signal);
    server = { ...server, ...JSON.parse(String(init.body)) };
    return Response.json({ vendor: server });
  });
});

afterEach(() => {
  cleanup();
  resetToasts();
});

const show = () => render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
const mount = () => {
  show();
  openVendor(FLORIST.name);
};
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
    expect(vendorDetails()).toHaveTextContent("0400 999 999");
    held.reads[1]!(Response.json({ vendors: [server] }));
    await settled();
    expect(vendorDetails()).toHaveTextContent("0400 999 999");
  });

  it("says nothing when the read a save replaced then fails", async () => {
    held.reads = [];
    invalidateVendors("wed_1");
    mount();
    await waitFor(() => expect(reads()).toHaveLength(1));
    choose("contacted");
    await waitFor(() => expect(reads()).toHaveLength(2));
    held.reads[1]!(Response.json({ vendors: [server] }));
    held.reads[0]!(new Response("{}", { status: 500 }));
    await settled();
    expect(status()).toHaveValue("contacted");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps an added vendor when a read was out before it", async () => {
    __resetVendorsCache();
    held.reads = [];
    show();
    await waitFor(() => expect(reads()).toHaveLength(1));
    held.reads[0]!(Response.json({ vendors: [] }));
    await screen.findByText("No vendors yet");
    invalidateVendors("wed_1");
    void ensureVendors("wed_1", authFetch);
    await waitFor(() => expect(reads()).toHaveLength(2));
    const added = { ...FLORIST, id: "ven_2", name: "Kyoto Lanterns" };
    held.writes = [];
    fireEvent.input(openAddVendor(), { target: { value: added.name } });
    sendNewVendor();
    await waitFor(() => expect(sent("POST")).toHaveLength(1));
    held.writes[0]!(Response.json({ vendor: added }));
    await waitFor(() => expect(reads()).toHaveLength(3));
    held.reads[1]!(Response.json({ vendors: [FLORIST] }));
    held.reads[2]!(Response.json({ vendors: [FLORIST, added] }));
    expect(await screen.findByText("Kyoto Lanterns")).toBeInTheDocument();
  });

  it("sends one status at a time, and shows the last one chosen throughout", async () => {
    held.writes = [];
    mount();
    choose("contacted");
    choose("quoted");
    await settled();
    expect(sent("PATCH")).toEqual([{ status: "contacted" }]);
    held.writes[0]!(answered({ status: "contacted" }));
    await waitFor(() =>
      expect(sent("PATCH")).toEqual([{ status: "contacted" }, { status: "quoted" }]),
    );
    expect(status()).toHaveValue("quoted");
    held.writes[1]!(answered({ status: "quoted" }));
    await settled();
    expect(status()).toHaveValue("quoted");
  });

  it("holds a third status until the second is answered", async () => {
    held.writes = [];
    mount();
    choose("contacted");
    choose("quoted");
    held.writes[0]!(answered({ status: "contacted" }));
    await waitFor(() => expect(sent("PATCH")).toHaveLength(2));
    choose("declined");
    await settled();
    expect(sent("PATCH")).toHaveLength(2);
    held.writes[1]!(answered({ status: "quoted" }));
    await waitFor(() => expect(sent("PATCH")[2]).toEqual({ status: "declined" }));
  });

  it("lists an added vendor once when a read brought it before the add was answered", async () => {
    const added = { ...FLORIST, id: "ven_2", name: "Kyoto Lanterns" };
    held.writes = [];
    mount();
    fireEvent.input(openAddVendor(), { target: { value: added.name } });
    sendNewVendor();
    await waitFor(() => expect(held.writes).toHaveLength(1));
    setCachedVendors("wed_1", [FLORIST, added]);
    held.writes[0]!(Response.json({ vendor: added }));
    await settled();
    expect(screen.getAllByRole("button", { name: added.name })).toHaveLength(1);
    expect(screen.getByText(FLORIST.name)).toBeInTheDocument();
  });

  it("says nothing of a refused status once another has been chosen", async () => {
    held.writes = [];
    mount();
    choose("contacted");
    choose("quoted");
    held.writes[0]!(new Response("{}", { status: 500 }));
    await waitFor(() => expect(sent("PATCH")).toHaveLength(2));
    held.writes[1]!(answered({ status: "quoted" }));
    await settled();
    expect(status()).toHaveValue("quoted");
    expect(screen.queryByText("Couldn't update that vendor.")).not.toBeInTheDocument();
  });

  it("puts the stored status back when the only change is refused", async () => {
    held.writes = [];
    mount();
    choose("contacted");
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

  it("goes to sign in when the save finds the session expired", async () => {
    mount();
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    authFetch.mockRejectedValueOnce(new AuthExpiredError());
    fireEvent.click(inForm("Save"));
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(within(theForm()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the form and its words when a save gets no answer", async () => {
    mount();
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    authFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(inForm("Save"));
    expect(await within(theForm()).findByRole("alert")).toHaveTextContent(
      "Couldn't save those changes. Try again.",
    );
    expect(field(/^phone/i)).toHaveValue("0400 999 999");
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it.each([
    ["answers 401", () => Promise.resolve(new Response("{}", { status: 401 }))],
    ["finds the session expired", () => Promise.reject(new AuthExpiredError())],
  ])("goes to sign in when the DELETE %s", async (_how, answer) => {
    mount();
    authFetch.mockImplementationOnce(answer);
    fireEvent.click(screen.getByRole("button", { name: `Delete ${FLORIST.name}` }), { detail: 1 });
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.queryByText("Couldn't delete that vendor.")).not.toBeInTheDocument();
  });

  it("says so when cire-api refuses a new vendor", async () => {
    held.writes = [];
    mount();
    fireEvent.input(openAddVendor(), { target: { value: "Band" } });
    sendNewVendor();
    await waitFor(() => expect(held.writes).toHaveLength(1));
    held.writes![0]!(new Response("{}", { status: 500 }));
    expect(await screen.findByText("Couldn't add that vendor.")).toBeInTheDocument();
  });

  it("keeps a new listing's link when a read that was out before it lands after", async () => {
    held.reads = [];
    invalidateVendors("wed_1");
    mount();
    await waitFor(() => expect(reads()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: `List in directory: ${FLORIST.name}` }));
    held.writes = [];
    fireEvent.input(screen.getByLabelText(/vendor email/i), {
      target: { value: "jo@florist.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "List + invite" }));
    await waitFor(() => expect(held.writes).toHaveLength(1));
    held.writes[0]!(Response.json({ directoryVendorId: "dv_1", invited: true }));
    const enquire = { name: `Enquire with ${FLORIST.name}` };
    expect(await screen.findByRole("button", enquire)).toBeInTheDocument();
    held.reads[0]!(Response.json({ vendors: [FLORIST] }));
    await settled();
    expect(screen.getByRole("button", enquire)).toBeInTheDocument();
  });

  it("closes on a second press of Edit, and sends nothing", async () => {
    mount();
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    fireEvent.click(editButton());
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: `Edit ${FLORIST.name}` })).not.toBeInTheDocument(),
    );
    expect(editButton()).toHaveAttribute("aria-expanded", "false");
    expect(sent("PATCH")).toEqual([]);
  });

  it("leaves focus where it has gone while the save was out", async () => {
    held.writes = [];
    mount();
    const elsewhere = screen.getByRole("button", { name: "Add vendor" });
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    field(/^phone/i).focus();
    fireEvent.click(inForm("Save"));
    await waitFor(() => expect(held.writes).toHaveLength(1));
    elsewhere.focus();
    held.writes[0]!(answered({ phone: "0400 999 999" }));
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: `Edit ${FLORIST.name}` })).not.toBeInTheDocument(),
    );
    expect(elsewhere).toHaveFocus();
  });

  it("shows a chosen status at once, and changes no other vendor", async () => {
    const other = {
      ...FLORIST,
      id: "ven_2",
      name: "Kyoto Lanterns",
      phone: "075 000",
      sortOrder: 1,
    };
    setCachedVendors("wed_1", [FLORIST, other]);
    held.writes = [];
    mount();
    const tile = (name: string) => screen.getByRole("button", { name }).closest("li");
    choose("contacted");
    await waitFor(() => expect(tile(FLORIST.name)).toHaveTextContent("Contacted"));
    expect(tile(other.name)).toHaveTextContent("Researching");
    held.writes[0]!(answered({ status: "contacted", phone: "0400 999 999" }));
    await waitFor(() => expect(vendorDetails()).toHaveTextContent("0400 999 999"));
    openVendor(other.name);
    expect(vendorDetails()).toHaveTextContent("075 000");
  });

  it("does not send a field nobody touched, whatever spaces it was stored with", async () => {
    setCachedVendors("wed_1", [{ ...FLORIST, contactName: " Jo " }]);
    mount();
    fireEvent.click(editButton());
    typePhone("0400 999 999");
    fireEvent.click(inForm("Save"));
    await waitFor(() => expect(sent("PATCH")).toEqual([{ phone: "0400 999 999" }]));
  });

  it("keeps showing a chosen status when a read that was out before it lands", async () => {
    held.reads = [];
    held.writes = [];
    invalidateVendors("wed_1");
    mount();
    await waitFor(() => expect(reads()).toHaveLength(1));
    choose("contacted");
    held.reads[0]!(Response.json({ vendors: [FLORIST] }));
    await settled();
    expect(status()).toHaveValue("contacted");
  });

  it("reads the list again when Undo finds none to put the vendor back in", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: `Delete ${FLORIST.name}` }), { detail: 1 });
    authFetch.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    invalidateVendors("wed_1");
    await ensureVendors("wed_1", authFetch).catch(() => {});
    toasts()[0]!.action!.onClick();
    expect(await screen.findByText(FLORIST.name)).toBeInTheDocument();
  });
});

describe("the listing form in a vendor's row", () => {
  const listing = () => screen.getByRole("button", { name: `List in directory: ${FLORIST.name}` });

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

describe("an invite past the daily limit", () => {
  const LIMIT =
    "This vendor has had five invites in 24 hours, counting any that did not send. Try again later.";
  const STOPPED = "The link sent to the old address has stopped working.";
  const invite = () => screen.getByRole("button", { name: `Send invite again to ${FLORIST.name}` });
  const address = () => screen.getByLabelText<HTMLInputElement>(/vendor email/i);
  const sendTo = async (email: string) => {
    held.writes = [];
    setCachedVendors("wed_1", [
      { ...FLORIST, directoryVendorId: "dv_1", inviteEmail: "old@bower.test" },
    ]);
    mount();
    fireEvent.click(invite());
    fireEvent.input(address(), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() => expect(held.writes).toHaveLength(1));
  };
  const refuse = async (body: object) => {
    held.writes!.at(-1)!(Response.json({ error: "invite_limit", ...body }, { status: 429 }));
    await settled();
  };

  it("says the old link has stopped where the address changed, and keeps the new one", async () => {
    await sendTo("new@bower.test");
    await refuse({ addressChanged: true });
    expect(screen.getByRole("alert")).toHaveTextContent(`${LIMIT} ${STOPPED}`);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(invite());
    expect(address()).toHaveValue("new@bower.test");
  });

  it("says the limit alone where the address stayed", async () => {
    await sendTo("old@bower.test");
    await refuse({});
    expect(screen.getByRole("alert")).toHaveTextContent(LIMIT);
    expect(screen.getByRole("alert")).not.toHaveTextContent(STOPPED);
  });

  it("says the old link has stopped at the limit on a day's invites too", async () => {
    await sendTo("new@bower.test");
    await refuse({ error: "invite_day_limit", addressChanged: true });
    expect(screen.getByRole("alert")).toHaveTextContent(
      `Cire limits how many vendor invites go out in a day, from you, from your wedding and to one address. Try again tomorrow. ${STOPPED}`,
    );
  });

  it("says both in a toast once the panel has closed", async () => {
    await sendTo("new@bower.test");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await refuse({ addressChanged: true });
    expect(toasts().map((t) => t.message)).toEqual([`${FLORIST.name}: ${LIMIT} ${STOPPED}`]);
  });
});

describe("a listing or an invite, and the row it changes", () => {
  const LISTED: VendorRow = {
    ...FLORIST,
    directoryVendorId: "dv_1",
    email: "crm@bower.test",
    inviteEmail: "old@bower.test",
  };
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const open = (listed: boolean) =>
    press(listed ? `Send invite again to ${FLORIST.name}` : `List in directory: ${FLORIST.name}`);
  const writes = () =>
    authFetch.mock.calls
      .filter(([, init]) => init?.method !== undefined)
      .map(([url]) => String(url).split("/vendors/")[1]);
  const start = (row: VendorRow) => {
    server = row;
    held.writes = [];
    setCachedVendors("wed_1", [row]);
    mount();
  };
  const answer = async (index: number, body: object) => {
    await waitFor(() => expect(held.writes!.length).toBeGreaterThan(index));
    held.writes![index]!(Response.json(body));
    await settled();
  };

  it.each([
    [
      false,
      [`${FLORIST.name}: Listed, but the claim invite to crm@bower.test did not send. Try again.`],
    ],
    [true, []],
  ])(
    "sends the invite alone from a panel opened while another view's listing was out, invited %s",
    async (invited, said) => {
      start({ ...FLORIST, email: "crm@bower.test" });
      open(false);
      press("List + invite");
      await waitFor(() => expect(writes()).toEqual(["ven_1/list-in-directory"]));
      cleanup();
      mount();
      open(false);
      expect(screen.getByRole("button", { name: "Listing…" })).toBeInTheDocument();

      await answer(0, { directoryVendorId: "dv_1", invited });
      expect(toasts().map((t) => t.message)).toEqual(said);

      press("Send invite");
      await waitFor(() => expect(writes()).toEqual(["ven_1/list-in-directory", "ven_1/invite"]));
    },
  );

  describe("when no answer comes in time", () => {
    let limits: { ms: number; end: () => void }[];
    beforeEach(() => {
      limits = [];
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const limit = new AbortController();
        limits.push({
          ms,
          end: () => limit.abort(new DOMException("The operation timed out.", "TimeoutError")),
        });
        return limit.signal;
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("says the invite may have gone, reads the list again, and lets the next write go", async () => {
      start(LISTED);
      open(true);
      press("Send invite");
      choose("contacted");
      await waitFor(() => expect(writes()).toEqual(["ven_1/invite"]));
      expect(limits.map(({ ms }) => ms)).toEqual([30_000]);
      expect(reads()).toHaveLength(0);

      limits[0]!.end();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "No answer came, so the invite may have gone. Ask the vendor before you send another.",
      );
      await waitFor(() => expect(reads().length).toBeGreaterThan(0));
      await waitFor(() => expect(writes()).toEqual(["ven_1/invite", "ven_1"]));
      expect(screen.getByRole("button", { name: "Send invite" })).not.toHaveAttribute(
        "aria-disabled",
      );
    });

    it("moves on to the invite alone when the listing had been made", async () => {
      start({ ...FLORIST, email: "crm@bower.test" });
      open(false);
      press("List + invite");
      await waitFor(() => expect(limits).toHaveLength(1));
      server = LISTED;

      limits[0]!.end();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "No answer came, so the vendor may be listed and the invite may have gone. Ask the vendor before you send another.",
      );
      expect(await screen.findByRole("button", { name: "Send invite" })).toBeInTheDocument();
    });
  });

  it("reads the list once when an edit brings a listing while a read is out", async () => {
    start({ ...FLORIST });
    held.reads = [];
    invalidateVendors("wed_1");
    void ensureVendors("wed_1", authFetch);
    await waitFor(() => expect(reads()).toHaveLength(1));
    choose("contacted");
    await answer(0, { vendor: { ...FLORIST, status: "contacted", directoryVendorId: "dv_1" } });
    expect(reads()).toHaveLength(2);
  });
});
