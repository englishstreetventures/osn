import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, peekCachedBudget, rereadBudget } from "../../src/lib/budget-store";
import { formatMinor } from "../../src/lib/money";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  lineRow,
  paymentRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";
import { openVendor } from "../test-support/vendor-page";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [
    vendorRow({ id: "ven_hall", name: "The Hall", category: "venue", quotedMinor: null }),
    vendorRow(),
  ];
  server.state.items = [lineRow()];
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = (over: { canEdit?: boolean; vendorsOpen?: boolean } = {}) =>
  render(() => (
    <BudgetView
      weddingId={WEDDING}
      canEdit={over.canEdit ?? true}
      canManage
      vendorsOpen={over.vendorsOpen ?? true}
    />
  ));
const row = () => screen.findByRole("button", { name: "Flowers" });
const openRow = async () => fireEvent.click(await row());
const linked = () =>
  screen.getByRole("button", { name: "Flowers" }).nextElementSibling?.textContent ?? null;
const choice = () => screen.findByRole<HTMLSelectElement>("combobox", { name: "Vendor" });
const open = async () => {
  await openRow();
  return choice();
};
const aud = (minor: number) => formatMinor(minor, "AUD", { wholeUnits: "exact" });
const differences = () => screen.queryAllByTestId("quote-difference").map((el) => el.textContent);
const saveOf = (select: HTMLElement) =>
  within(select.closest("form")!).queryByRole("button", { name: "Save" });
const save = (select: HTMLElement) => fireEvent.click(saveOf(select)!);

describe("a budget line's vendor", () => {
  it("starts on nobody, lists the line's own category first, and links on Save", async () => {
    show();
    const select = await open();
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "No vendor",
      "Bower & Bloom",
      "The Hall",
    ]);
    fireEvent.change(select, { target: { value: "ven_1" } });
    expect(server.writes()).toEqual([]);
    save(select);
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    expect(server.sent.at(-1)).toMatchObject({
      path: "/budget/items/bit_1/vendor",
      body: { vendorId: "ven_1", from: null },
    });
    await waitFor(() => expect(select).toHaveFocus());
  });

  it("unlinks on No vendor, keeping the figures", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    const select = await open();
    expect(select.value).toBe("ven_1");
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).toBeNull());
    expect(server.state.items[0]).toMatchObject({ vendorId: null, quotedMinor: 480_000 });
  });

  it("opened before the vendors are read, still starts on the vendor the line has", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    const release = server.hold("GET /vendors");
    show();
    await openRow();
    expect(await screen.findByText("Loading your vendors…")).toBeInTheDocument();
    release();
    expect((await choice()).value).toBe("ven_1");
  });

  it("offers no Save when nobody was chosen, so a vendor on their toast keeps the line", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    show();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    openVendor("Bower & Bloom");
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    await waitFor(() => expect(linked()).toBeNull());
    const select = await open();
    expect(select.value).toBe("");
    expect(saveOf(select)).toBeNull();
    fireEvent.submit(select.closest("form")!);
    expect(server.writes()).toEqual([]);
    toasts()
      .find((t) => t.action)!
      .action!.onClick();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
  });

  it("offers no Save when the line's vendor is one this page cannot name", async () => {
    server.state.items = [lineRow({ vendorId: "ven_unknown" })];
    show();
    await waitFor(() => expect(server.reads("/vendors")).toBe(2));
    const select = await open();
    expect(saveOf(select)).toBeNull();
    fireEvent.submit(select.closest("form")!);
    expect(server.writes()).toEqual([]);
  });

  it("keeps the choice when a figure on the line changes before Save", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.change(screen.getByLabelText("Quote"), { target: { value: "5000" } });
    await waitFor(() => expect(server.state.items[0]!.quotedMinor).toBe(500_000));
    expect(await choice()).toBe(select);
    expect(select.value).toBe("ven_1");
    save(select);
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
  });

  it("starts from the line's own vendor each time it is opened", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    await openRow();
    expect((await open()).value).toBe("");
  });

  it("says why a refused save was refused, and names no vendor", async () => {
    show();
    const select = await open();
    server.refuse("PUT /budget/items/bit_1/vendor", 409, { error: "line_has_another_vendor" });
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    const said = await within(select.closest("form")!).findByRole("alert");
    expect(said).toHaveTextContent("Someone else has just linked that line to another vendor.");
    expect(linked()).toBeNull();
  });

  it("says the wait and the failure of the vendor list out loud", async () => {
    const release = server.hold("GET /vendors");
    server.refuse("GET /vendors", 500);
    show();
    await openRow();
    await screen.findByText("Loading your vendors…");
    const spoken = screen.getAllByRole("status").map((el) => el.textContent);
    expect(spoken).toContain("Loading your vendors…");
    release();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your vendors.");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("says there is no vendor to choose from", async () => {
    server.state.vendors = [];
    show();
    await openRow();
    expect(await screen.findByText(/^No vendors yet/)).toBeInTheDocument();
  });

  it("offers the vendor's quote, and takes it only when pressed", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    show();
    await openRow();
    await waitFor(() =>
      expect(differences()).toEqual([
        `Their quote is ${aud(500_000)}. This line's is ${aud(420_000)}. Use ${aud(500_000)}`,
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Use / }));
    await waitFor(() => expect(differences()).toEqual([]));
    expect(server.sent.at(-1)).toMatchObject({
      path: "/budget/items/bit_1",
      body: { quotedMinor: 500_000 },
    });
    expect(screen.getByLabelText("Quote")).toHaveFocus();
  });

  it("compares several lines with the vendor's quote once, on the first of them", async () => {
    server.state.items = [
      lineRow({ vendorId: "ven_1", quotedMinor: 100_000 }),
      lineRow({ id: "bit_2", name: "Arch", vendorId: "ven_1", quotedMinor: null, createdAt: 2 }),
    ];
    show();
    await openRow();
    await waitFor(() =>
      expect(differences()).toEqual([
        `Their quote is ${aud(480_000)}. Their 2 lines come to ${aud(100_000)}.`,
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Arch" }));
    expect(differences()).toEqual([]);
  });

  it("Cancel sends nothing and hands focus back", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Cancel" }));
    expect(select).toHaveFocus();
    expect(select.value).toBe("");
    expect(server.writes()).toEqual([]);
  });

  it("sends one link for two presses of Save", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    const release = server.hold("PUT /budget/items/bit_1/vendor");
    save(select);
    fireEvent.submit(select.closest("form")!);
    release();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    expect(server.writes()).toEqual(["PUT /budget/items/bit_1/vendor"]);
  });

  it("is not read and not offered where the wedding has no Vendors", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ vendorsOpen: false });
    await openRow();
    expect(screen.queryByLabelText("Vendor")).not.toBeInTheDocument();
    expect(linked()).toBeNull();
    expect(server.reads("/vendors")).toBe(0);
  });

  it("is not offered by an API that sends no marker, nor to a viewer, who still reads it", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ canEdit: false });
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    await openRow();
    expect(screen.getByTestId("line-vendor")).toHaveTextContent("With Bower & Bloom");
    expect(screen.queryByLabelText("Vendor")).not.toBeInTheDocument();
    cleanup();
    __resetBudgetCache();
    server.state.vendorLinks = false;
    show();
    await openRow();
    expect(screen.getByLabelText("Quote")).toBeInTheDocument();
    expect(screen.queryByLabelText("Vendor")).not.toBeInTheDocument();
  });

  it("reads the vendors again, once, for a line whose vendor the list does not hold", async () => {
    server.state.vendors = [];
    show();
    await screen.findByText("Flowers");
    await waitFor(() => expect(server.reads("/vendors")).toBe(1));
    cleanup();
    __resetBudgetCache();
    server.state.vendors = [vendorRow()];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    expect(server.reads("/vendors")).toBe(2);
    cleanup();
    __resetBudgetCache();
    server.state.items = [lineRow({ vendorId: "ven_never" })];
    show();
    await screen.findByText("Flowers");
    await waitFor(() => expect(server.reads("/vendors")).toBe(3));
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    expect(server.reads("/vendors")).toBe(3);
  });

  it("changes without losing what is half typed in the details", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    const select = await open();
    const label = screen.getByLabelText<HTMLInputElement>("Payment");
    fireEvent.input(label, { target: { value: "Depo" } });
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).toBeNull());
    expect(screen.getByLabelText("Payment")).toBe(label);
    expect(label.value).toBe("Depo");
  });
});

describe("two writes to one line", () => {
  const cell = (name: string) => screen.findByLabelText<HTMLInputElement>(name);
  const type = async (name: string, value: string) =>
    fireEvent.change(await cell(name), { target: { value } });

  it("keep both figures when the second is typed before the first is answered", async () => {
    show();
    await openRow();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Final price", "4900");
    expect((await cell("Final price")).value).toBe("4900");
    expect(server.writes()).toHaveLength(1);
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    await waitFor(() =>
      expect(server.state.items[0]).toMatchObject({ quotedMinor: 500_000, actualMinor: 490_000 }),
    );
    expect((await cell("Quote")).value).toBe("5000");
    expect((await cell("Final price")).value).toBe("4900");
  });

  it("keep a figure typed twice at the last one, whatever is answered first", async () => {
    show();
    await openRow();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Quote", "5100");
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    expect((await cell("Quote")).value).toBe("5100");
    await waitFor(() => expect(server.state.items[0]!.quotedMinor).toBe(510_000));
    expect((await cell("Quote")).value).toBe("5100");
  });

  it("show that a co-host has priced the line per head, when an estimate is typed on it", async () => {
    show();
    await openRow();
    Object.assign(server.state.items[0]!, { unitPriceMinor: 2_500 });
    await type("Estimate", "3000");
    expect(await screen.findByTestId("per-head-summary")).toHaveTextContent(
      `${formatMinor(2_500, "AUD")} per head`,
    );
  });

  it("know each other's link: the second says the one the first has made", async () => {
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    show();
    const release = server.hold("PUT /budget/items/bit_1/vendor");
    await screen.findByRole("button", { name: "Bower & Bloom" });
    openVendor("Bower & Bloom");
    fireEvent.click(await screen.findByRole("button", { name: "Budget for Bower & Bloom" }));
    const line = await screen.findByLabelText("Budget line");
    fireEvent.change(line, { target: { value: "bit_1" } });
    save(line);
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_hall" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toBe("The Hall"));
    expect(server.sent.filter((s) => s.method === "PUT").map((s) => s.body)).toEqual([
      { vendorId: "ven_1", from: null },
      { vendorId: "ven_hall", from: "ven_1" },
    ]);
  });

  it("go on from what the line had when the first of them is refused", async () => {
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    show();
    server.refuse("PUT /budget/items/bit_1/vendor", 500);
    const release = server.hold("PUT /budget/items/bit_1/vendor");
    await screen.findByRole("button", { name: "Bower & Bloom" });
    openVendor("Bower & Bloom");
    fireEvent.click(await screen.findByRole("button", { name: "Budget for Bower & Bloom" }));
    const line = await screen.findByLabelText("Budget line");
    fireEvent.change(line, { target: { value: "bit_1" } });
    save(line);
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_hall" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toBe("The Hall"));
    expect(server.sent.findLast((s) => s.method === "PUT")!.body).toEqual({
      vendorId: "ven_hall",
      from: null,
    });
  });

  it("keep a link and the quote that was on its way", async () => {
    show();
    await openRow();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    const select = await choice();
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toBe("Bower & Bloom"));
    expect((await cell("Quote")).value).toBe("5000");
    expect(server.state.items[0]).toMatchObject({ quotedMinor: 500_000, vendorId: "ven_1" });
  });
});

describe("a write while an older read of the budget is out", () => {
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cached = () => peekCachedBudget(WEDDING)!;
  const payments = async () => {
    server.state.payments = [
      paymentRow(),
      paymentRow({ id: "pay_2", label: "Balance", createdAt: 2 }),
    ];
    show();
    await openRow();
  };

  const whileReading = async (write: () => void) => {
    const reads = server.reads("/budget");
    const release = server.hold("GET /budget");
    const old = rereadBudget(WEDDING, server.authFetch);
    write();
    await waitFor(() => expect(server.reads("/budget")).toBe(reads + 2));
    release();
    expect(await old).toBe(false);
  };

  it("keeps a payment marked paid", async () => {
    await payments();
    await whileReading(() => fireEvent.click(screen.getByLabelText("Deposit paid")));
    expect(cached().payments.map((p) => p.paidAt)).toEqual([9, null]);
  });

  it("keeps a deleted payment away, though the read lands before the answer", async () => {
    await payments();
    const answer = server.hold("DELETE /budget/items/bit_1/payments/pay_1");
    const release = server.hold("GET /budget");
    const old = rereadBudget(WEDDING, server.authFetch);
    fireEvent.click(screen.getAllByRole("button", { name: /^Delete payment/ })[0]!);
    release();
    await old;
    expect(cached().payments).toHaveLength(2);
    answer();
    await waitFor(() => expect(cached().payments.map((p) => p.id)).toEqual(["pay_2"]));
    await whileReading(() =>
      fireEvent.click(screen.getByRole("button", { name: /^Delete payment/ })),
    );
    expect(cached().payments).toEqual([]);
  });

  it("keeps the last total typed", async () => {
    show();
    const type = async (value: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Change the total" }));
      fireEvent.input(screen.getByLabelText(/^Total budget/), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    fireEvent.click(await screen.findByRole("button", { name: "Set a budget" }));
    fireEvent.input(screen.getByLabelText(/^Total budget/), { target: { value: "9000" } });
    await whileReading(() => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(cached().budgetTotalMinor).toBe(900_000);
    const first = server.hold("PUT /budget/total");
    const second = server.hold("PUT /budget/total");
    await type("8000");
    await type("7000");
    first();
    await turn();
    expect(cached().budgetTotalMinor).toBe(700_000);
    second();
  });

  it("a line or payment that a read has already brought is not there twice", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add item" }));
    let release = server.hold("POST /budget/items");
    fireEvent.input(screen.getByLabelText("Item"), { target: { value: "Arch" } });
    fireEvent.submit(screen.getByLabelText("Item").closest("form")!);
    await rereadBudget(WEDDING, server.authFetch);
    expect(cached().items).toHaveLength(2);
    release();
    await turn();
    expect(cached().items).toHaveLength(2);

    await openRow();
    const label = await screen.findByLabelText("Payment");
    release = server.hold("POST /budget/items/bit_1/payments");
    fireEvent.input(label, { target: { value: "Deposit" } });
    fireEvent.input(screen.getByLabelText("Amount"), { target: { value: "100" } });
    fireEvent.submit(label.closest("form")!);
    await rereadBudget(WEDDING, server.authFetch);
    expect(cached().payments).toHaveLength(1);
    release();
    await turn();
    expect(cached().payments).toHaveLength(1);
  });
});

describe("a payment in the details", () => {
  const box = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "Deposit paid" });
  const label = () => screen.getByLabelText<HTMLInputElement>("Payment");
  const sendPayment = () => {
    fireEvent.input(label(), { target: { value: "Bond" } });
    fireEvent.input(screen.getByLabelText("Amount"), { target: { value: "100" } });
    fireEvent.submit(label().closest("form")!);
  };

  it("is unticked again when it was ticked by mistake", async () => {
    server.state.payments = [paymentRow()];
    show();
    await openRow();
    fireEvent.click(box());
    await waitFor(() => expect(server.state.payments[0]!.paidAt).not.toBeNull());
    fireEvent.click(box());
    await waitFor(() => expect(server.state.payments[0]!.paidAt).toBeNull());
    expect(box()).not.toBeChecked();
  });

  it("leaves the next one alone when the one before it is refused", async () => {
    show();
    await openRow();
    server.refuse("POST /budget/items/bit_1/payments", 500);
    const release = server.hold("POST /budget/items/bit_1/payments");
    sendPayment();
    fireEvent.input(label(), { target: { value: "Balance" } });
    release();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add that payment.");
    expect(label()).toHaveValue("Balance");
  });
});

describe("a change to a line that the server refuses", () => {
  const said = async (message: string) =>
    expect(await screen.findByRole("alert")).toHaveTextContent(message);

  it("says so when an item is not added, keeping what was typed", async () => {
    show();
    await row();
    server.refuse("POST /budget/items", 500);
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const name = screen.getByLabelText<HTMLInputElement>("Item");
    fireEvent.input(name, { target: { value: "Lights" } });
    fireEvent.submit(name.closest("form")!);
    await said("Couldn't add that item.");
    expect(name).toHaveValue("Lights");
  });

  it("puts a deleted payment back, and says so", async () => {
    server.state.payments = [paymentRow()];
    show();
    await openRow();
    server.refuse("DELETE /budget/items/bit_1/payments/pay_1", 500);
    fireEvent.click(screen.getByRole("button", { name: /^Delete payment/ }));
    expect(screen.queryByRole("checkbox", { name: "Deposit paid" })).toBeNull();
    await said("Couldn't delete that payment.");
    expect(await screen.findByRole("checkbox", { name: "Deposit paid" })).toBeVisible();
  });

  it("puts the total back, and says so", async () => {
    server.state.budgetTotalMinor = 1_000_000;
    show();
    await row();
    server.refuse("PUT /budget/total", 500);
    fireEvent.click(screen.getByRole("button", { name: "Change the total" }));
    fireEvent.input(screen.getByLabelText("Total budget (AUD)"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await said("Couldn't save the budget total.");
    await waitFor(() => expect(peekCachedBudget(WEDDING)!.budgetTotalMinor).toBe(1_000_000));
  });

  it("says so when notes are not saved, keeping them in the field", async () => {
    show();
    await openRow();
    server.refuse("PATCH /budget/items/bit_1", 500);
    const notes = screen.getByLabelText<HTMLTextAreaElement>("Notes");
    fireEvent.input(notes, { target: { value: "Ask about parking" } });
    fireEvent.change(notes);
    await said("Couldn't save those notes.");
    await waitFor(() => expect(peekCachedBudget(WEDDING)!.items[0]!.notes).toBeNull());
    await new Promise((done) => setTimeout(done, 0));
    expect(notes).toHaveValue("Ask about parking");
  });

  it("says so in a toast once the item has been closed", async () => {
    show();
    await openRow();
    server.refuse("PATCH /budget/items/bit_1", 500);
    const release = server.hold("PATCH /budget/items/bit_1");
    fireEvent.change(screen.getByLabelText("Quote"), { target: { value: "1" } });
    await openRow();
    expect(screen.queryByLabelText("Quote")).toBeNull();
    release();
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual(["Couldn't save that amount."]),
    );
  });

  it("says so in a toast when the vendor's quote is not taken", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    show();
    await openRow();
    server.refuse("PATCH /budget/items/bit_1", 500);
    fireEvent.click(await screen.findByRole("button", { name: /^Use / }));
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual(["Couldn't save that amount."]),
    );
    await waitFor(() => expect(differences()).toHaveLength(1));
  });

  it("puts a typed figure back, and says so", async () => {
    show();
    await openRow();
    const quote = await screen.findByLabelText<HTMLInputElement>("Quote");
    server.refuse("PATCH /budget/items/bit_1", 500);
    fireEvent.change(quote, { target: { value: "1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save that amount.");
    await waitFor(() => expect(peekCachedBudget(WEDDING)!.items[0]!.quotedMinor).toBe(480_000));
    expect(quote.value).toBe("4800");
  });

  it("puts a deleted line back, and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      show();
      await openRow();
      server.refuse("DELETE /budget/items/bit_1", 500);
      fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
      await waitFor(() => expect(screen.queryByText("Flowers")).not.toBeInTheDocument());
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't delete that item.");
      expect(await row()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
