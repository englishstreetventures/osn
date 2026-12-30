import { AuthExpiredError } from "@shared/rp-auth";
import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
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
const CLAIMED: VendorRow = { ...LISTED, inviteEmail: null };
const BAND: VendorRow = {
  ...LISTED,
  id: "ven_2",
  directoryVendorId: "dv_2",
  name: "The Band",
  inviteEmail: "band@example.test",
  sortOrder: 1,
};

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
  redirectToLogin.mockReset();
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
        body: JSON.parse(String(init.body)),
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

const mount = (rows: VendorRow[], canEdit = true) => {
  server = rows;
  setCachedVendors("wed_1", rows);
  render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={canEdit} />);
};
const listButton = (v = UNLISTED) => {
  openVendor(v.name);
  return screen.queryByRole("button", { name: `List in directory: ${v.name}` });
};
const againButton = (v = LISTED) => {
  openVendor(v.name);
  return screen.queryByRole("button", { name: `Send invite again to ${v.name}` });
};
const address = () => screen.getByLabelText<HTMLInputElement>(/vendor email/i);
const type = (value: string) => fireEvent.input(address(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const sent = () => writes.map(({ method, path, body }) => ({ method, path, body }));
const settled = () => new Promise((done) => setTimeout(done, 20));
const answer = async (index: number, body: unknown, status = 200) => {
  await waitFor(() => expect(writes.length).toBeGreaterThan(index));
  writes[index]!.answer(Response.json(body, { status }));
  await settled();
};

describe("what a vendor's row offers", () => {
  it("lists one with no listing, invites again one nobody has claimed, and else neither", () => {
    mount([
      { ...UNLISTED, id: "a", name: "Unlisted" },
      { ...LISTED, id: "b", name: "Unclaimed" },
      { ...CLAIMED, id: "c", name: "Claimed" },
    ]);
    const offered = (name: string) => {
      openVendor(name);
      return screen
        .queryAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((label) => label === `List in directory: ${name}` || label?.endsWith(`to ${name}`));
    };
    expect(offered("Unlisted")).toEqual(["List in directory: Unlisted"]);
    expect(offered("Unclaimed")).toEqual(["Send invite again to Unclaimed"]);
    expect(offered("Claimed")).toEqual([]);
  });

  it("says in words what each button does", () => {
    mount([UNLISTED, BAND]);
    expect(listButton()).toHaveTextContent("List in directory");
    expect(againButton(BAND)).toHaveTextContent("Send invite again");
  });

  it("warns that a changed address stops the old link only where a link went out", async () => {
    mount([UNLISTED, BAND]);
    fireEvent.click(listButton()!);
    expect(address()).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/link sent to the old one/i)).not.toBeInTheDocument();
    press("List + invite");
    expect(await screen.findByRole("button", { name: "Listing…" })).toBeInTheDocument();
    fireEvent.click(againButton(BAND)!);
    expect(address()).toHaveAccessibleDescription(/link sent to the old one stops working/i);
  });

  it("offers a viewer nothing to send", () => {
    mount([LISTED], false);
    expect(againButton()).toBeNull();
  });
});

describe("sending an invite again", () => {
  it("starts from the address last used, sends the typed one and says where it went", async () => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    expect(againButton()).toHaveAttribute("aria-expanded", "true");
    expect(address()).toHaveValue("listing@bower.test");
    expect(address()).toHaveAccessibleDescription(
      "If you change the address, the link sent to the old one stops working.",
    );
    type(" jo@bower.test ");
    press("Send invite");
    await answer(0, { invited: true });

    expect(sent()).toEqual([
      { method: "POST", path: "ven_1/invite", body: { email: "jo@bower.test" } },
    ]);
    expect(
      screen.getByText(
        "We emailed Bower & Bloom a new link to claim their listing at jo@bower.test.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send invite" })).not.toBeInTheDocument();

    press("Done");
    expect(againButton()).toHaveFocus();
    fireEvent.click(againButton()!);
    expect(address()).toHaveValue("jo@bower.test");
    expect(reads).toBe(0);
  });

  it("keeps the form, filled, when the email did not send, so one press tries again", async () => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    type("jo@bower.test");
    press("Send invite");
    await answer(0, { invited: false });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The invite to jo@bower.test did not send. Try again.",
    );
    expect(address()).toHaveValue("jo@bower.test");
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await answer(1, { invited: true });
    expect(sent()[1]).toEqual(sent()[0]);
    expect(screen.getByText(/we emailed bower & bloom/i)).toBeInTheDocument();
  });

  it("says the vendor may have claimed the listing on a 409, and reads the list again", async () => {
    mount([LISTED, BAND]);
    fireEvent.click(againButton()!);
    press("Send invite");
    server = [CLAIMED, BAND];
    await answer(0, { error: "vendor_not_invitable" }, 409);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This vendor can't be invited again. They may have claimed the listing.",
    );
    expect(reads).toBe(1);
    expect(address()).toHaveValue("listing@bower.test");
    expect(againButton()).toBeNull();

    press("Cancel");
    expect(screen.queryByLabelText(/vendor email/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Bower & Bloom" })).toHaveFocus();
    expect(againButton(BAND)).toBeInTheDocument();
  });

  it.each([
    [
      429,
      "invite_limit",
      "This vendor has had five invites in 24 hours, counting any that did not send. Try again later.",
    ],
    [429, "Too many requests", "Too many tries for now. Wait a minute, then try again."],
    [404, "vendor_not_found", "Someone else on the wedding removed this vendor."],
    [500, "Internal error", "Couldn't send that invite. Try again."],
    [
      429,
      "invite_day_limit",
      "Cire limits how many vendor invites go out in a day, from you, from your wedding and to one address. Try again tomorrow.",
    ],
    [503, "invites_unavailable", "Couldn't send that invite. Try again."],
    [400, "Missing or invalid fields", "Couldn't send that invite. Try again."],
  ])("on a %i %s says so and keeps the form", async (status, error, words) => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    type("jo@bower.test");
    press("Send invite");
    await answer(0, { error }, status);

    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(address()).toHaveValue("jo@bower.test");
    expect(reads).toBe(0);
    press("Cancel");
    fireEvent.click(againButton()!);
    expect(address()).toHaveValue("listing@bower.test");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    [429, "invite_day_limit", /Cire limits how many vendor invites go out in a day/],
    [400, "Missing or invalid fields", /Couldn't list that vendor in the directory\. Try again\./],
  ])("on a first listing's %i %s says so and keeps the form", async (status, error, words) => {
    mount([UNLISTED]);
    fireEvent.click(listButton()!);
    type("jo@bower.test");
    press("List + invite");
    await answer(0, { error }, status);

    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(address()).toHaveValue("jo@bower.test");
    expect(againButton()).toBeNull();
  });

  it.each([
    ["an invite", LISTED, "Send invite"],
    ["a first listing", UNLISTED, "List + invite"],
  ])("on %s refused with 400, blames the address where it is not one", async (_what, row, send) => {
    mount([row]);
    fireEvent.click((againButton() ?? listButton())!);
    type("jo@bower");
    press(send);
    await answer(0, { error: "Missing or invalid fields" }, 400);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "That email address doesn't look right. Check it, then try again.",
    );
    expect(address()).toHaveValue("jo@bower");
  });

  it("says so when no answer comes, and can send again", async () => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(1));
    writes[0]!.fail(new TypeError("Failed to fetch"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't send that invite. Try again.",
    );
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
  });

  it("goes to sign in when the session has ended", async () => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    press("Send invite");
    await answer(0, {}, 401);
    expect(redirectToLogin).toHaveBeenCalledTimes(1);

    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
    writes[1]!.fail(new AuthExpiredError());
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("after a first listing", () => {
  const listFirst = async (body: unknown, status?: number) => {
    mount([UNLISTED]);
    fireEvent.click(listButton()!);
    type("jo@bower.test");
    press("List + invite");
    await answer(0, body, status);
  };

  it("offers the invite again, from the address just used", async () => {
    await listFirst({ directoryVendorId: "dv_1", invited: true });
    expect(screen.getByText(/^Listed! We emailed Bower & Bloom/)).toBeInTheDocument();
    expect(listButton()).toBeNull();

    press("Done");
    expect(againButton()).toHaveFocus();
    fireEvent.click(againButton()!);
    expect(address()).toHaveValue("jo@bower.test");
  });

  it("sends the invite alone once the listing was made and its email was not", async () => {
    await listFirst({ directoryVendorId: "dv_1", invited: false });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Listed, but the claim invite to jo@bower.test did not send.",
    );
    expect(address()).toHaveValue("jo@bower.test");

    press("Send invite");
    await answer(1, { invited: true });
    expect(sent()[1]).toEqual({
      method: "POST",
      path: "ven_1/invite",
      body: { email: "jo@bower.test" },
    });
    expect(screen.getByText(/we emailed bower & bloom a new link/i)).toBeInTheDocument();
  });

  it("reads the list again when a co-host listed the vendor first", async () => {
    mount([UNLISTED]);
    fireEvent.click(listButton()!);
    press("List + invite");
    server = [LISTED];
    await answer(0, { error: "vendor_has_listing" }, 409);

    expect(screen.getByRole("alert")).toHaveTextContent("This vendor is already listed.");
    expect(reads).toBe(1);
    expect(listButton()).toBeNull();
    press("Cancel");
    expect(againButton()).toHaveFocus();
  });

  it("asks for an address before it lists a vendor that has none", async () => {
    mount([{ ...UNLISTED, email: null }]);
    fireEvent.click(listButton()!);
    press("List + invite");
    await settled();
    expect(sent()).toEqual([]);
    expect(address().validity.valueMissing).toBe(true);
  });

  it("says in the form when the listing fails", async () => {
    await listFirst({ error: "Internal error" }, 500);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't list that vendor in the directory.",
    );
    expect(address()).toHaveValue("jo@bower.test");
    expect(listButton()).toBeInTheDocument();
  });

  it("still offers the invite once the vendor is edited", async () => {
    mount([LISTED]);
    openVendor("Bower & Bloom");
    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "contacted" },
    });
    const { inviteEmail: _listOnly, ...row } = LISTED;
    await answer(0, { vendor: { ...row, status: "contacted", phone: "0400 999 999" } });

    expect(againButton()).toBeInTheDocument();
    expect(vendorDetails()).toHaveTextContent("0400 999 999");
    fireEvent.click(againButton()!);
    expect(address()).toHaveValue("listing@bower.test");
  });
});

describe("a send that is out while the page moves on", () => {
  it("changes its own row and nothing in another vendor's panel", async () => {
    mount([LISTED, BAND]);
    fireEvent.click(againButton()!);
    type("jo@bower.test");
    press("Send invite");
    fireEvent.click(againButton(BAND)!);
    type("drummer@example.test");
    await answer(0, { invited: true });

    expect(address()).toHaveValue("drummer@example.test");
    expect(screen.queryByText(/we emailed/i)).not.toBeInTheDocument();
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(sent()[1]).toMatchObject({
      path: "ven_2/invite",
      body: { email: "drummer@example.test" },
    });

    fireEvent.click(againButton()!);
    expect(address()).toHaveValue("jo@bower.test");
  });

  it("leaves the other vendors' addresses as they were", async () => {
    mount([LISTED, BAND]);
    fireEvent.click(againButton()!);
    type("jo@bower.test");
    press("Send invite");
    await answer(0, { invited: true });
    fireEvent.click(againButton(BAND)!);
    expect(address()).toHaveValue("band@example.test");
  });

  it("holds one vendor's send while another's is answered", async () => {
    mount([LISTED, BAND]);
    fireEvent.click(againButton()!);
    press("Send invite");
    fireEvent.click(againButton(BAND)!);
    press("Send invite");
    await answer(0, { invited: true });
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    press("Sending…");
    await settled();
    expect(writes).toHaveLength(2);

    await answer(1, { invited: false });
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(3));
  });

  it("says nothing of a refusal once its panel is closed", async () => {
    mount([LISTED, BAND]);
    fireEvent.click(againButton()!);
    press("Send invite");
    fireEvent.click(againButton(BAND)!);
    await answer(0, { error: "Internal error" }, 500);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends no second invite for the vendor when its panel is opened again", async () => {
    mount([LISTED]);
    fireEvent.click(againButton()!);
    press("Send invite");
    await waitFor(() => expect(writes).toHaveLength(1));
    press("Cancel");
    fireEvent.click(againButton()!);
    press("Sending…");
    fireEvent.submit(address().closest("form")!);
    await settled();
    expect(writes).toHaveLength(1);

    await answer(0, { invited: true });
    expect(screen.getByText(/we emailed bower & bloom/i)).toBeInTheDocument();
  });

  it("waits for a change to the row before it lists it, so neither undoes the other", async () => {
    mount([UNLISTED]);
    openVendor("Bower & Bloom");
    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "contacted" },
    });
    fireEvent.click(listButton()!);
    type("jo@bower.test");
    press("List + invite");
    type("typed-while-it-waits@bower.test");
    await settled();
    expect(sent().map(({ method }) => method)).toEqual(["PATCH"]);

    await answer(0, { vendor: { ...UNLISTED, status: "contacted" } });
    expect(sent()[1]).toMatchObject({
      path: "ven_1/list-in-directory",
      body: { name: "Bower & Bloom", email: "jo@bower.test", categories: ["florals"] },
    });
    await answer(1, { directoryVendorId: "dv_1", invited: true });
    expect(againButton()).toBeInTheDocument();
    expect(screen.getByLabelText("Status for Bower & Bloom")).toHaveValue("contacted");
  });

  it("holds a change to the row until the listing is answered", async () => {
    mount([UNLISTED]);
    fireEvent.click(listButton()!);
    press("List + invite");
    openVendor("Bower & Bloom");
    fireEvent.change(screen.getByLabelText("Status for Bower & Bloom"), {
      target: { value: "contacted" },
    });
    await settled();
    expect(sent().map(({ method }) => method)).toEqual(["POST"]);

    await answer(0, { directoryVendorId: "dv_1", invited: true });
    await answer(1, {
      vendor: { ...UNLISTED, directoryVendorId: "dv_1", status: "contacted" },
    });
    expect(againButton()).toBeInTheDocument();
  });
});
