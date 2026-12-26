import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { openVendor, vendorDetails } from "../test-support/vendor-page";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const UNLISTED: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Bower & Bloom",
  category: "florals",
  status: "researching",
  contactName: null,
  email: "crm@bower.test",
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};
const LISTED: VendorRow = {
  ...UNLISTED,
  directoryVendorId: "dv_1",
  inviteEmail: "listing@bower.test",
};
const BAND: VendorRow = {
  ...LISTED,
  id: "ven_2",
  directoryVendorId: "dv_2",
  name: "The Band",
  inviteEmail: "band@example.test",
  sortOrder: 1,
};
const answered = ({ inviteEmail: _listOnly, ...row }: VendorRow) => ({ vendor: row });

type Write = {
  method: string;
  path: string;
  body: unknown;
  answer: (res: Response) => void;
  fail: (err: unknown) => void;
};
let writes: Write[];
let server: VendorRow[];
let reads: number;

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  writes = [];
  reads = 0;
  authFetch.mockReset();
  authFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === undefined) {
      reads += 1;
      return Promise.resolve(Response.json({ vendors: server }));
    }
    return new Promise<Response>((answer, fail) =>
      writes.push({
        method: init.method!,
        path: String(url).split("/vendors/")[1]!,
        body: init.body ? JSON.parse(String(init.body)) : null,
        answer,
        fail,
      }),
    );
  });
});
afterEach(() => {
  cleanup();
  resetToasts();
});

const show = () => render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} />);
const mount = (rows: VendorRow[]) => {
  server = rows;
  setCachedVendors("wed_1", rows);
  return show();
};
const list = () => {
  openVendor(UNLISTED.name);
  return screen.getByRole("button", { name: /^List in directory/ });
};
const again = (v = LISTED) => {
  openVendor(v.name);
  return screen.getByRole("button", { name: `Send invite again to ${v.name}` });
};
const address = () => screen.getByLabelText<HTMLInputElement>(/vendor email/i);
const type = (value: string) => fireEvent.input(address(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const said = () => toasts().map((t) => t.message);
const settled = () => new Promise((done) => setTimeout(done, 20));
const answer = async (index: number, body: unknown, status = 200) => {
  await waitFor(() => expect(writes.length).toBeGreaterThan(index));
  writes[index]!.answer(Response.json(body, { status }));
  await settled();
};

describe("a listing that waits behind an edit", () => {
  it("is made with the name and service the edit saved", async () => {
    mount([UNLISTED]);
    openVendor(UNLISTED.name);
    press("Edit Bower & Bloom");
    const form = within(screen.getByRole("form", { name: "Edit Bower & Bloom" }));
    fireEvent.input(form.getByLabelText(/^vendor name/i), { target: { value: "Bower & Co" } });
    fireEvent.change(form.getByLabelText(/^service/i), { target: { value: "decor_styling" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    fireEvent.click(list());
    type("jo@bower.test");
    press("List + invite");
    await settled();
    expect(writes).toHaveLength(1);

    await answer(0, answered({ ...UNLISTED, name: "Bower & Co", category: "decor_styling" }));

    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({
      path: "ven_1/list-in-directory",
      body: { name: "Bower & Co", email: "jo@bower.test", categories: ["decor_styling"] },
    });
  });
});

describe("a send that outlives the view", () => {
  it("is still out in a view opened after it, which sends no second one", async () => {
    mount([LISTED]);
    fireEvent.click(again());
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(1));
    cleanup();

    show();
    fireEvent.click(again());
    press("Sending…");
    await settled();
    expect(writes).toHaveLength(1);

    await answer(0, { invited: true });
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
  });

  it("holds a change made in a view opened after it", async () => {
    mount([UNLISTED]);
    fireEvent.click(list());
    press("List + invite");
    await waitFor(() => expect(writes).toHaveLength(1));
    cleanup();

    show();
    openVendor("Bower & Bloom");
    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "contacted" },
    });
    await settled();
    expect(writes).toHaveLength(1);

    await answer(0, { directoryVendorId: "dv_1", invited: true });
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.method).toBe("PATCH");
  });

  it("says in a toast that it did not go", async () => {
    mount([LISTED]);
    fireEvent.click(again());
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(1));
    cleanup();
    await answer(0, { error: "Internal error" }, 500);
    expect(said()).toEqual(["Bower & Bloom: Couldn't send that invite. Try again."]);
  });
});

describe("a send that fails once its panel has closed", () => {
  const send = async () => {
    mount([LISTED, BAND]);
    fireEvent.click(again());
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(1));
  };

  it.each([
    ["was closed", () => press("Cancel")],
    ["gave way to another vendor's", () => fireEvent.click(again(BAND))],
    ["went with its vendor", () => press("Delete Bower & Bloom")],
  ])("names the vendor in a toast when the panel %s", async (_, leave) => {
    await send();
    leave();
    await answer(0, { invited: false });
    expect(said()).toContain(
      "Bower & Bloom: The invite to listing@bower.test did not send. Try again.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says so in a toast when no answer comes", async () => {
    await send();
    press("Cancel");
    writes[0]!.fail(new TypeError("Failed to fetch"));
    await waitFor(() =>
      expect(said()).toEqual(["Bower & Bloom: Couldn't send that invite. Try again."]),
    );
  });

  it("says nothing in a toast while the panel is open, or when it went", async () => {
    await send();
    await answer(0, { error: "Internal error" }, 500);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
    press("Cancel");
    await answer(1, { invited: true });
    expect(said()).toEqual([]);
  });
});

describe("a listing someone else made", () => {
  it("moves the open form on to the invite alone", async () => {
    mount([UNLISTED]);
    fireEvent.click(list());
    type("jo@bower.test");
    press("List + invite");
    server = [LISTED];
    await answer(0, { error: "vendor_has_listing" }, 409);
    expect(screen.getByRole("alert")).toHaveTextContent("This vendor is already listed.");
    expect(address()).toHaveValue("jo@bower.test");

    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ path: "ven_1/invite", body: { email: "jo@bower.test" } });
  });

  it("offers no invite when the listing cannot take one", async () => {
    mount([UNLISTED]);
    fireEvent.click(list());
    press("List + invite");
    server = [{ ...LISTED, inviteEmail: null }];
    await answer(0, { error: "vendor_has_listing" }, 409);
    expect(screen.queryByRole("button", { name: "Send invite" })).not.toBeInTheDocument();
  });

  it("is read from the list when a change to the row brings it", async () => {
    mount([UNLISTED]);
    server = [{ ...LISTED, status: "contacted" }];
    openVendor("Bower & Bloom");
    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "contacted" },
    });
    await answer(0, answered({ ...LISTED, status: "contacted" }));
    await waitFor(() => expect(again()).toBeInTheDocument());
    expect(reads).toBe(1);

    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "quoted" },
    });
    await answer(1, answered({ ...LISTED, status: "quoted" }));
    expect(reads).toBe(1);
  });
});

describe("what the panel says and where focus goes", () => {
  it("puts focus on Done, and the words in a region that was there before them", async () => {
    mount([LISTED]);
    fireEvent.click(again());
    const region = within(vendorDetails()).getByRole("status");
    expect(region).toBeEmptyDOMElement();
    press("Send invite");
    await answer(0, { invited: true });

    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent("We emailed Bower & Bloom a new link");
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
  });

  it("leaves focus where the organiser has taken it", async () => {
    mount([LISTED]);
    fireEvent.click(again());
    press("Send invite");
    const elsewhere = screen.getByRole("button", { name: "Add vendor" });
    elsewhere.focus();
    await answer(0, { invited: true });
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  it("reads a refusal as an error, and a listing whose email did not go as a warning", async () => {
    mount([UNLISTED]);
    fireEvent.click(list());
    press("List + invite");
    await answer(0, { error: "Internal error" }, 500);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^Error.*Couldn't list that vendor in the directory\. Try again\.$/,
    );
    press("List + invite");
    await answer(1, { directoryVendorId: "dv_1", invited: false });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^Warning.*Listed, but the claim invite to crm@bower\.test did not send\. Try again\.$/,
    );
    press("Send invite");
    await answer(2, { invited: false });
    expect(screen.getByRole("alert")).toHaveTextContent(/^Error.*did not send\. Try again\.$/);
  });

  it("names the form by its vendor", () => {
    mount([LISTED]);
    fireEvent.click(again());
    expect(screen.getByRole("form", { name: "Invite Bower & Bloom" })).toContainElement(address());
  });
});
