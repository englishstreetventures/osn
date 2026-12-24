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
const toggle = () => screen.findByRole("button", { name: "Vendor for Flowers" });
const linked = () => screen.queryByTestId("line-vendor");
const open = async () => {
  fireEvent.click(await toggle());
  return screen.findByRole<HTMLSelectElement>("combobox", { name: "Vendor" });
};
const aud = (minor: number) => formatMinor(minor, "AUD");
const differences = () => screen.queryAllByTestId("quote-difference").map((el) => el.textContent);
const save = (select: HTMLElement) =>
  fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Save" }));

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
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(server.sent.at(-1)).toMatchObject({
      path: "/budget/items/bit_1/vendor",
      body: { vendorId: "ven_1", from: null },
    });
    expect(await toggle()).toHaveFocus();
  });

  it("unlinks on No vendor, keeping the figures", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(linked()).toBeInTheDocument());
    const select = await open();
    expect(select.value).toBe("ven_1");
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).not.toBeInTheDocument());
    expect(server.state.items[0]).toMatchObject({ vendorId: null, quotedMinor: 480_000 });
  });

  it("opened before the vendors are read, still starts on the vendor the line has", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    const release = server.hold("GET /vendors");
    show();
    fireEvent.click(await toggle());
    expect(await screen.findByText("Loading your vendors…")).toBeInTheDocument();
    release();
    expect((await screen.findByRole<HTMLSelectElement>("combobox", { name: "Vendor" })).value).toBe(
      "ven_1",
    );
  });

  it("Save sends nothing when nobody was chosen, so a vendor on their toast keeps the line", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    show();
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    await waitFor(() => expect(linked()).not.toBeInTheDocument());
    const select = await open();
    expect(select.value).toBe("");
    save(select);
    await waitFor(() => expect(select).not.toBeInTheDocument());
    expect(server.writes()).toEqual([]);
    toasts()
      .find((t) => t.action)!
      .action!.onClick();
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
  });

  it("Save sends nothing when the line's vendor is one this page cannot name", async () => {
    server.state.items = [lineRow({ vendorId: "ven_unknown" })];
    show();
    await waitFor(() => expect(server.reads("/vendors")).toBe(2));
    const select = await open();
    save(select);
    await waitFor(() => expect(select).not.toBeInTheDocument());
    expect(server.writes()).toEqual([]);
  });

  it("keeps the choice when a figure on the line changes before Save", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.change(screen.getByLabelText("Quote"), { target: { value: "5000" } });
    await waitFor(() => expect(server.state.items[0]!.quotedMinor).toBe(500_000));
    const now = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Vendor" });
    await waitFor(() => expect(now.value).toBe("ven_1"));
    save(now);
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
  });

  it("starts from the line's own vendor each time it is opened", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.click(await toggle());
    expect((await open()).value).toBe("");
  });

  it("says why a refused save was refused, above Save, and names no vendor", async () => {
    show();
    const select = await open();
    server.refuse("PUT /budget/items/bit_1/vendor", 409, { error: "line_has_another_vendor" });
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    const said = await within(select.closest("form")!).findByRole("alert");
    expect(said).toHaveTextContent("Someone else has just linked that line to another vendor.");
    expect(linked()).not.toBeInTheDocument();
  });

  it("says the wait and the failure of the vendor list out loud", async () => {
    const release = server.hold("GET /vendors");
    server.refuse("GET /vendors", 500);
    show();
    fireEvent.click(await toggle());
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
    fireEvent.click(await toggle());
    expect(await screen.findByText(/^No vendors yet/)).toBeInTheDocument();
  });

  it("offers the vendor's quote, and takes it only when pressed", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    show();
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
    expect(await toggle()).toHaveFocus();
  });

  it("compares several lines with the vendor's quote once, on the first of them", async () => {
    server.state.items = [
      lineRow({ vendorId: "ven_1", quotedMinor: 100_000 }),
      lineRow({ id: "bit_2", name: "Arch", vendorId: "ven_1", quotedMinor: null, createdAt: 2 }),
    ];
    show();
    await waitFor(() =>
      expect(differences()).toEqual([
        `Their quote is ${aud(480_000)}. Their 2 lines come to ${aud(100_000)}.`,
      ]),
    );
    expect(
      within(screen.getByText("Flowers").closest("li")!).getByTestId("quote-difference"),
    ).toBeInTheDocument();
  });

  it("Cancel sends nothing and hands focus back", async () => {
    show();
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    fireEvent.click(within(select.closest("form")!).getByRole("button", { name: "Cancel" }));
    expect(await toggle()).toHaveFocus();
    expect(server.writes()).toEqual([]);
  });

  it("is not read and not offered where the wedding has no Vendors", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ vendorsOpen: false });
    expect(await screen.findByText("Flowers")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
    expect(linked()).not.toBeInTheDocument();
    expect(server.reads("/vendors")).toBe(0);
  });

  it("is not offered by an API that sends no marker, nor to a viewer, who still reads it", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show({ canEdit: false });
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
    cleanup();
    __resetBudgetCache();
    server.state.vendorLinks = false;
    show();
    await screen.findByText("Flowers");
    expect(screen.queryByRole("button", { name: /^Vendor for/ })).not.toBeInTheDocument();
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
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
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
    await waitFor(() => expect(linked()).toHaveTextContent("With Bower & Bloom"));
    expect(server.reads("/vendors")).toBe(3);
  });

  it("changes without closing what is half typed on the row", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^payments/ }));
    const label = await screen.findByLabelText<HTMLInputElement>("Payment label");
    fireEvent.input(label, { target: { value: "Depo" } });
    const select = await open();
    fireEvent.change(select, { target: { value: "" } });
    save(select);
    await waitFor(() => expect(linked()).not.toBeInTheDocument());
    expect(screen.getByLabelText<HTMLInputElement>("Payment label").value).toBe("Depo");
  });
});

describe("two writes to one line", () => {
  const cell = (name: string) => screen.findByLabelText<HTMLInputElement>(name);
  const type = async (name: string, value: string) =>
    fireEvent.change(await cell(name), { target: { value } });

  it("keep both figures when the second is typed before the first is answered", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Actual", "4900");
    expect((await cell("Actual")).value).toBe("4900.00");
    expect(server.writes()).toHaveLength(1);
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    await waitFor(() =>
      expect(server.state.items[0]).toMatchObject({ quotedMinor: 500_000, actualMinor: 490_000 }),
    );
    expect((await cell("Quote")).value).toBe("5000.00");
    expect((await cell("Actual")).value).toBe("4900.00");
  });

  it("keep a figure typed twice at the last one, whatever is answered first", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    await type("Quote", "5100");
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    expect((await cell("Quote")).value).toBe("5100.00");
    await waitFor(() => expect(server.state.items[0]!.quotedMinor).toBe(510_000));
    expect((await cell("Quote")).value).toBe("5100.00");
  });

  it("show that a co-host has priced the line per head, when an estimate is typed on it", async () => {
    show();
    await cell("Est");
    Object.assign(server.state.items[0]!, { unitPriceMinor: 2_500 });
    await type("Est", "3000");
    expect(await screen.findByTestId("per-head-summary")).toHaveTextContent(
      `${aud(2_500)} per head`,
    );
  });

  it("know each other's link: the second says the one the first has made", async () => {
    render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
    show();
    const release = server.hold("PUT /budget/items/bit_1/vendor");
    fireEvent.click(await screen.findByRole("button", { name: "Budget for Bower & Bloom" }));
    const line = await screen.findByLabelText("Budget line");
    fireEvent.change(line, { target: { value: "bit_1" } });
    save(line);
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_hall" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toHaveTextContent("With The Hall"));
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
    fireEvent.click(await screen.findByRole("button", { name: "Budget for Bower & Bloom" }));
    const line = await screen.findByLabelText("Budget line");
    fireEvent.change(line, { target: { value: "bit_1" } });
    save(line);
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_hall" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toHaveTextContent("With The Hall"));
    expect(server.sent.findLast((s) => s.method === "PUT")!.body).toEqual({
      vendorId: "ven_hall",
      from: null,
    });
  });

  it("keep a link and the quote that was on its way", async () => {
    show();
    const release = server.hold("PATCH /budget/items/bit_1");
    await type("Quote", "5000");
    const select = await open();
    fireEvent.change(select, { target: { value: "ven_1" } });
    save(select);
    release();
    await waitFor(() => expect(linked()).toBeInTheDocument());
    expect((await cell("Quote")).value).toBe("5000.00");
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
    fireEvent.click(await screen.findByRole("button", { name: /^payments/ }));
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
    fireEvent.click(screen.getAllByRole("button", { name: "Delete payment" })[0]!);
    release();
    await old;
    expect(cached().payments).toHaveLength(2);
    answer();
    await waitFor(() => expect(cached().payments.map((p) => p.id)).toEqual(["pay_2"]));
    await whileReading(() =>
      fireEvent.click(screen.getByRole("button", { name: "Delete payment" })),
    );
    expect(cached().payments).toEqual([]);
  });

  it("keeps a line where it was moved to", async () => {
    server.state.items.push(lineRow({ id: "bit_2", name: "Arch", sortOrder: 1 }));
    show();
    await screen.findByText("Arch");
    await whileReading(() => fireEvent.click(screen.getAllByRole("button", { name: /down/i })[0]!));
    expect(cached().items.map((line) => [line.id, line.sortOrder])).toEqual([
      ["bit_1", 1],
      ["bit_2", 0],
    ]);
  });

  it("keeps the last total typed", async () => {
    show();
    const type = async (value: string) => {
      fireEvent.click(await screen.findByRole("button", { name: /budget$|Set a budget/ }));
      fireEvent.input(screen.getByLabelText(/^Total budget/), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    await toggle();
    fireEvent.click(screen.getByRole("button", { name: /Set a budget/ }));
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
    await toggle();
    let release = server.hold("POST /budget/items");
    fireEvent.input(screen.getByLabelText("Item"), { target: { value: "Arch" } });
    fireEvent.submit(screen.getByLabelText("Item").closest("form")!);
    await rereadBudget(WEDDING, server.authFetch);
    expect(cached().items).toHaveLength(2);
    release();
    await turn();
    expect(cached().items).toHaveLength(2);

    fireEvent.click(screen.getAllByRole("button", { name: /^payments/ })[0]!);
    const label = await screen.findByLabelText("Payment label");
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

describe("a change to a line that the server refuses", () => {
  it("puts a typed figure back, and says so", async () => {
    show();
    const quote = await screen.findByLabelText<HTMLInputElement>("Quote");
    server.refuse("PATCH /budget/items/bit_1", 500);
    fireEvent.change(quote, { target: { value: "1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save that amount.");
    await waitFor(() => expect(peekCachedBudget(WEDDING)!.items[0]!.quotedMinor).toBe(480_000));
  });

  it("puts a deleted line back, and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      show();
      await toggle();
      server.refuse("DELETE /budget/items/bit_1", 500);
      fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
      await waitFor(() => expect(screen.queryByText("Flowers")).not.toBeInTheDocument());
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't delete that item.");
      expect(await toggle()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
