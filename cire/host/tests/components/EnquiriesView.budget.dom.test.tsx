import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EnquiriesView from "../../src/components/EnquiriesView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, clearVendorLinks, rereadBudget } from "../../src/lib/budget-store";
import { __resetEnquiriesCache } from "../../src/lib/enquiries-store";
import { formatMinor } from "../../src/lib/money";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  enquiryRow,
  lineRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
    activeProfileId: () => "p_me",
  }),
}));

beforeEach(() => {
  __resetBudgetCache();
  __resetEnquiriesCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [vendorRow({ quotedMinor: 480_000 })];
  server.state.enquiries = [enquiryRow()];
});

const aud = (minor: number) => formatMinor(minor, "AUD", { wholeUnits: "exact" });

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = async (canEdit = true) => {
  render(() => <EnquiriesView weddingId={WEDDING} currency="AUD" canEdit={canEdit} />);
  fireEvent.click(await screen.findByRole("button", { name: /Bower & Bloom/ }));
};
const add = () => screen.findByRole("button", { name: "Add to budget" });
const messages = () => toasts().map((t) => t.message);

describe("adding an enquiry to the budget", () => {
  it("says the figure it was added at, then says it is there instead of offering it again", async () => {
    await show();
    fireEvent.click(await add());
    expect(await screen.findByText(`In your budget at ${aud(480_000)}`)).toBeInTheDocument();
    expect(messages()).toEqual([`Added to budget at ${aud(480_000)}`]);
    expect(screen.queryByRole("button", { name: "Add to budget" })).not.toBeInTheDocument();
    expect(server.writes()).toEqual(["POST /enquiries/enq_1/add-to-budget"]);
    expect(screen.getByText(`In your budget at ${aud(480_000)}`)).toHaveFocus();
  });

  it("says so when a co-host had added it, and makes no second line", async () => {
    await show();
    await add();
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 450_000 })];
    fireEvent.click(await add());
    expect(await screen.findByText(`In your budget at ${aud(450_000)}`)).toBeInTheDocument();
    expect(messages()).toEqual(["Already in your budget"]);
    expect(server.state.items).toHaveLength(1);
  });

  it("asks about an older line in the same category, and adds nothing until answered", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    const select = await screen.findByLabelText<HTMLSelectElement>("Budget line");
    expect(select.value).toBe("");
    expect(select).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Add to budget" })).not.toBeInTheDocument();
    expect(server.writes()).toEqual([]);
    fireEvent.change(select, { target: { value: "bit_1" } });
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(`In your budget at ${aud(480_000)}`)).toBeInTheDocument();
    expect(server.writes()).toEqual(["PUT /budget/items/bit_1/vendor"]);
  });

  it("asks about the category the vendor has been moved to since the inbox was read", async () => {
    server.state.items = [lineRow({ name: "Photographer", category: "photography" })];
    await show();
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    await screen.findByRole("button", { name: "Bower & Bloom" });
    openVendor("Bower & Bloom");
    fireEvent.click(screen.getByRole("button", { name: "Edit Bower & Bloom" }));
    const form = await screen.findByRole("form", { name: "Edit Bower & Bloom" });
    fireEvent.change(within(form).getByLabelText(/^service/i), {
      target: { value: "photography" },
    });
    fireEvent.input(within(form).getByLabelText(/^vendor name/i), { target: { value: "Fern" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(document.querySelector('[aria-current="true"]')).toHaveTextContent("Fern"),
    );
    fireEvent.click(await add());
    expect(await screen.findByLabelText("Budget line")).toBeInTheDocument();
    expect(server.writes()).toEqual(["PATCH /vendors/ven_1"]);
  });

  it("makes a new line when that is the answer, and Cancel gives focus back", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    let select = await screen.findByLabelText<HTMLSelectElement>("Budget line");
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Cancel" }));
    expect(await add()).toHaveFocus();
    fireEvent.click(await add());
    select = await screen.findByLabelText<HTMLSelectElement>("Budget line");
    fireEvent.change(select, { target: { value: "new" } });
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(messages()).toEqual([`Added to budget at ${aud(480_000)}`]));
    expect(server.writes()).toEqual(["POST /enquiries/enq_1/add-to-budget"]);
    expect(server.state.items).toHaveLength(2);
  });

  it("adds nothing when the budget cannot be read, and says so", async () => {
    server.refuse("GET /budget", 500);
    server.refuse("GET /budget", 500);
    await show();
    fireEvent.click(await add());
    await waitFor(() =>
      expect(messages()).toEqual([
        "Couldn't check your budget, so nothing was added. Please try again.",
      ]),
    );
    expect(server.writes()).toEqual([]);
  });

  it("asks about the older line though the read it waited on was dropped for a newer one", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    const release = server.hold("GET /budget");
    await show();
    fireEvent.click(await add());
    clearVendorLinks(WEDDING, "ven_gone", () => void rereadBudget(WEDDING, server.authFetch));
    release();
    expect(await screen.findByLabelText("Budget line")).toBeInTheDocument();
    expect(server.writes()).toEqual([]);
  });

  it("adds nothing while no read has come back for good", async () => {
    const first = server.hold("GET /budget");
    await show();
    fireEvent.click(await add());
    clearVendorLinks(WEDDING, "ven_gone");
    const second = server.hold("GET /budget");
    first();
    await waitFor(() => expect(server.reads("/budget")).toBe(2));
    clearVendorLinks(WEDDING, "ven_gone");
    second();
    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toMatch(/^Couldn't check your budget, so nothing was added/);
    expect(server.writes()).toEqual([]);
  });

  it("says a refused add in a toast, and still offers it", async () => {
    await show();
    server.refuse("POST /enquiries/enq_1/add-to-budget", 500);
    fireEvent.click(await add());
    await waitFor(() => expect(messages()).toEqual(["Couldn't add that line. Try again."]));
    expect(await add()).toBeInTheDocument();
  });

  it("says a refused answer in the question, which stays open", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    const select = await screen.findByLabelText<HTMLSelectElement>("Budget line");
    expect(select).toHaveAccessibleDescription(
      "Your budget has a line this could be. Choose it, or add a new one.",
    );
    server.refuse("PUT /budget/items/bit_1/vendor", 409, { error: "line_has_another_vendor" });
    fireEvent.change(select, { target: { value: "bit_1" } });
    const form = select.closest("form")!;
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "Someone else has just linked that line to another vendor.",
    );
    expect(messages()).toEqual([]);
  });

  it("takes the question away once a co-host has put the vendor in the budget", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    const select = await screen.findByLabelText("Budget line");
    server.state.items[0]!.vendorId = "ven_1";
    await rereadBudget(WEDDING, server.authFetch);
    const said = await screen.findByText(`In your budget at ${aud(480_000)}`);
    expect(select).not.toBeInTheDocument();
    await waitFor(() => expect(said).toHaveFocus());
  });

  it("asks nothing on another enquiry, and says that nothing was added", async () => {
    server.state.enquiries.push(
      enquiryRow({ id: "enq_2", vendorId: "ven_2", vendorName: "Fern", quotedMinor: 90_000 }),
    );
    server.state.items = [lineRow({ name: "Table flowers" })];
    const release = server.hold("GET /budget");
    await show();
    fireEvent.click(await add());
    fireEvent.click(await screen.findByRole("button", { name: /Fern/ }));
    release();
    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toMatch(/^Nothing was added for Bower & Bloom/);
    expect(screen.queryByLabelText("Budget line")).not.toBeInTheDocument();
    expect(server.writes()).toEqual([]);
  });

  it("closes the question when another enquiry is opened", async () => {
    server.state.enquiries.push(enquiryRow({ id: "enq_2", vendorId: "ven_2", vendorName: "Fern" }));
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    await screen.findByLabelText("Budget line");
    fireEvent.click(await screen.findByRole("button", { name: /Fern/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Bower & Bloom/ }));
    expect(await add()).toBeInTheDocument();
    expect(screen.queryByLabelText("Budget line")).not.toBeInTheDocument();
  });

  it("works with an API that sends neither marker nor line, and reads the budget again", async () => {
    server.state.vendorLinks = false;
    server.state.items = [lineRow({ name: "Table flowers" })];
    await show();
    fireEvent.click(await add());
    await waitFor(() => expect(messages()).toEqual(["Added to budget"]));
    await waitFor(() => expect(server.reads("/budget")).toBe(2));
    expect(server.writes()).toEqual(["POST /enquiries/enq_1/add-to-budget"]);
  });

  it("tells a viewer it is in the budget, and offers nothing", async () => {
    server.state.items = [
      lineRow({ vendorId: "ven_1", quotedMinor: null }),
      lineRow({ id: "bit_2", vendorId: "ven_1" }),
    ];
    await show(false);
    expect(await screen.findByText("In your budget: 2 lines")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add to budget" })).not.toBeInTheDocument();
  });
});
