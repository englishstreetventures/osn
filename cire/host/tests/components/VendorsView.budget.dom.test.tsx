import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, invalidateBudget } from "../../src/lib/budget-store";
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
  server.state.vendors = [vendorRow()];
});

const aud = (minor: number) => formatMinor(minor, "AUD");

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = (canEdit = true) =>
  render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit={canEdit} />);
const showBudget = () =>
  render(() => <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen />);

const toggle = (name = "Bower & Bloom") =>
  screen.findByRole("button", { name: `Budget for ${name}` });
const openPanel = async (name?: string) => {
  fireEvent.click(await toggle(name));
  return screen.findByRole("group", { name: /in the budget$/ });
};
const figures = () => screen.queryAllByTestId("vendor-budget-line").map((el) => el.textContent);
const choose = (panel: HTMLElement, value: string) =>
  fireEvent.change(within(panel).getByLabelText("Budget line"), { target: { value } });
const press = (within_: HTMLElement, name: string) =>
  fireEvent.click(within(within_).getByRole("button", { name }));
const undo = (name: string) =>
  toasts()
    .find((t) => t.action?.ariaLabel === `Undo deleting “${name}”`)!
    .action!.onClick();
const expire = () => {
  for (const { id } of toasts()) toast.dismiss(id);
};

describe("a vendor's line in the budget", () => {
  it("is made once from the vendor's quote, shown on the row, and hands focus back", async () => {
    show();
    const panel = await openPanel();
    press(panel, "Add to budget");
    await waitFor(() =>
      expect(figures()).toEqual([`In the budget: Bower & Bloom · quote ${aud(480_000)}`]),
    );
    expect(server.writes()).toEqual(["POST /vendors/ven_1/budget-lines"]);
    expect(toasts().map((t) => t.message)).toEqual([`Added to budget at ${aud(480_000)}`]);
    expect(await toggle()).toHaveFocus();
    expect(await toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("sends one add for two quick presses", async () => {
    show();
    const release = server.hold("POST /vendors/ven_1/budget-lines");
    const panel = await openPanel();
    press(panel, "Add to budget");
    fireEvent.click(within(panel).getByRole("button", { name: /Add/ }));
    release();
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.writes()).toHaveLength(1);
  });

  it("shows the same figures as the Budget: actual, and what is paid of the payments", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1", actualMinor: 450_000 })];
    server.state.payments = [
      paymentRow({ paidAt: 5 }),
      paymentRow({ id: "pay_2", amountMinor: 200_000 }),
      paymentRow({ id: "pay_3", budgetItemId: "bit_other", amountMinor: 7 }),
    ];
    show(false);
    await waitFor(() =>
      expect(figures()).toEqual([
        `In the budget: Flowers · quote ${aud(480_000)} · actual ${aud(450_000)} · ${aud(100_000)} paid of ${aud(300_000)}`,
      ]),
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks about an older line in the same category before it makes another", async () => {
    server.state.items = [
      lineRow({ id: "bit_old", name: "Table flowers" }),
      lineRow({ id: "bit_hall", name: "Hall", category: "venue" }),
      lineRow({ id: "bit_taken", name: "Taken", vendorId: "ven_2" }),
    ];
    show();
    const panel = await openPanel();
    expect(within(panel).queryByRole("button", { name: "Add to budget" })).not.toBeInTheDocument();
    const select = within(panel).getByLabelText<HTMLSelectElement>("Budget line");
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Choose…",
      "Table flowers",
      "Hall",
      "A new line",
    ]);

    press(panel, "Save");
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Choose a line");
    expect(server.writes()).toEqual([]);

    choose(panel, "bit_old");
    press(panel, "Save");
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.sent.at(-1)).toMatchObject({
      method: "PUT",
      path: "/budget/items/bit_old/vendor",
      body: { vendorId: "ven_1", from: null },
    });
    expect(server.state.items).toHaveLength(3);
    expect(await toggle()).toHaveFocus();
  });

  it("makes a further line only under a name, with no quote of its own", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    const panel = await openPanel();
    choose(panel, "new");
    press(panel, "Save");
    expect(await within(panel).findByRole("alert")).toHaveTextContent("needs a name");
    expect(server.writes()).toEqual([]);
    fireEvent.input(within(panel).getByLabelText("Name"), { target: { value: " Arch hire " } });
    press(panel, "Save");
    await waitFor(() =>
      expect(figures()).toEqual([
        `In the budget: Flowers · quote ${aud(480_000)}`,
        "In the budget: Arch hire · no figures yet",
      ]),
    );
    expect(server.sent.at(-1)?.body).toEqual({ name: "Arch hire" });
  });

  it("unlinks a line, keeps it, and keeps focus in the panel", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    const panel = await openPanel();
    press(panel, "Unlink Flowers from Bower & Bloom");
    await waitFor(() => expect(figures()).toEqual([]));
    expect(server.state.items).toMatchObject([{ vendorId: null, quotedMinor: 480_000 }]);
    expect(server.sent.at(-1)?.body).toEqual({ vendorId: null, from: "ven_1" });
    await waitFor(() => expect(within(panel).getByLabelText("Budget line")).toHaveFocus());
  });

  it("says why a refused link was refused, keeps the panel, and reads again", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    show();
    const panel = await openPanel();
    server.state.items[0]!.vendorId = "ven_2";
    choose(panel, "bit_1");
    press(panel, "Save");
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "Someone else has just linked that line to another vendor.",
    );
    await waitFor(() => expect(server.reads("/budget")).toBe(2));
  });

  it("shows a line whose answer was lost, once the budget is read again", async () => {
    show();
    const panel = await openPanel();
    const { items } = server.state;
    server.refuse("POST /vendors/ven_1/budget-lines", 500);
    items.push(lineRow({ id: "bit_lost", vendorId: "ven_1" }));
    press(panel, "Add to budget");
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't add that line");
  });

  it("keeps the new line when a read sent before it lands after", async () => {
    show();
    const panel = await openPanel();
    invalidateBudget(WEDDING);
    const release = server.hold("GET /budget");
    const { ensureBudget } = await import("../../src/lib/budget-store");
    const old = ensureBudget(WEDDING, server.authFetch);
    press(panel, "Add to budget");
    await waitFor(() => expect(figures()).toHaveLength(1));
    release();
    await old;
    await waitFor(() => expect(server.reads("/budget")).toBe(3));
    expect(figures()).toHaveLength(1);
  });

  it("offers no link when the API sends no marker for it, or the budget was not read", async () => {
    server.state.vendorLinks = false;
    show();
    await screen.findByText("Bower & Bloom");
    await waitFor(() => expect(server.reads("/budget")).toBe(1));
    expect(screen.queryByRole("button", { name: /^Budget for/ })).not.toBeInTheDocument();
  });
});

describe("two quotes that differ", () => {
  const notes = () => screen.queryAllByTestId("quote-difference").map((el) => el.textContent);

  it("are both said, and the line takes theirs only when the couple press", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    show();
    await waitFor(() =>
      expect(notes()).toEqual([
        `Their quote is ${aud(500_000)}. This line's is ${aud(420_000)}. Use ${aud(500_000)}`,
      ]),
    );
    expect(server.writes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /^Use / }));
    await waitFor(() => expect(notes()).toEqual([]));
    expect(server.sent.at(-1)).toMatchObject({
      path: "/budget/items/bit_1",
      body: { quotedMinor: 500_000 },
    });
    expect(server.state.vendors[0]!.quotedMinor).toBe(500_000);
    expect(await toggle()).toHaveFocus();
  });

  it.each([
    [
      "a line with none",
      500_000,
      [null],
      `Their quote is ${aud(500_000)}. This line has none. Use ${aud(500_000)}`,
    ],
    [
      "several lines",
      500_000,
      [300_000, 120_000],
      `Their quote is ${aud(500_000)}. Their 2 lines come to ${aud(420_000)}.`,
    ],
    ["several lines that agree", 420_000, [300_000, 120_000], null],
    ["a vendor with none", null, [420_000], null],
    ["the same quote", 420_000, [420_000], null],
  ])("%s", async (_, theirs, quotes, says) => {
    server.state.vendors = [vendorRow({ quotedMinor: theirs })];
    server.state.items = quotes.map((quotedMinor, i) =>
      lineRow({ id: `bit_${i}`, name: `Line ${i}`, vendorId: "ven_1", quotedMinor, createdAt: i }),
    );
    show();
    await waitFor(() => expect(figures()).toHaveLength(quotes.length));
    expect(notes()).toEqual(says === null ? [] : [says]);
  });

  it("offer a viewer no change", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show(false);
    await waitFor(() => expect(notes()).toHaveLength(1));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("deleting one end of a link", () => {
  it("a vendor: the budget keeps the line, without them, and Undo links it again", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    showBudget();
    const named = () => screen.queryByTestId("line-vendor");
    await waitFor(() => expect(named()).toHaveTextContent("With Bower & Bloom"));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    await waitFor(() => expect(named()).not.toBeInTheDocument());
    expect(screen.getByText("Flowers")).toBeInTheDocument();
    expect(toasts().at(-1)?.message).toContain("Its budget line stays.");

    undo("Bower & Bloom");
    await waitFor(() => expect(named()).toHaveTextContent("With Bower & Bloom"));
    expect(server.writes()).toEqual([]);

    expire();
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    expire();
    await waitFor(() => expect(server.writes()).toEqual(["DELETE /vendors/ven_1"]));
    fireEvent.click(await screen.findByRole("button", { name: "Vendor for Flowers" }));
    expect(named()).not.toBeInTheDocument();
    expect(server.state.items).toMatchObject([{ vendorId: null, quotedMinor: 480_000 }]);
  });

  it("a line: it leaves the vendor's row, and an add meanwhile makes one new line", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    await waitFor(() => expect(figures()).toEqual([]));

    const panel = await openPanel();
    press(panel, "Add to budget");
    await waitFor(() =>
      expect(figures()).toEqual([`In the budget: Bower & Bloom · quote ${aud(480_000)}`]),
    );
    expect(server.writes()).toEqual([
      "POST /vendors/ven_1/budget-lines",
      "DELETE /budget/items/bit_1",
      "POST /vendors/ven_1/budget-lines",
    ]);
    expect(server.state.items).toHaveLength(1);
    expect(toasts().some((t) => t.action)).toBe(false);
  });

  it("a line whose DELETE is already out: the add waits for it, then makes one", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    const { authFetch } = server;
    let letDelete: (() => void) | undefined;
    server.authFetch = async (url, init) => {
      if (init?.method === "DELETE") await new Promise<void>((resolve) => (letDelete = resolve));
      return authFetch(url, init);
    };
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    expire();
    await waitFor(() => expect(letDelete).toBeDefined());
    const panel = await openPanel();
    press(panel, "Add to budget");
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    letDelete!();
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.state.items.map((it) => it.id)).toEqual(["bit_new1"]);
  });

  it("a line, then its vendor for good, then Undo of the line: it is back with no vendor", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    toast.dismiss(toasts().find((t) => String(t.message).includes("Bower"))!.id);
    await waitFor(() => expect(server.writes()).toEqual(["DELETE /vendors/ven_1"]));
    undo("Flowers");
    fireEvent.click(await screen.findByRole("button", { name: "Vendor for Flowers" }));
    expect(screen.queryByTestId("line-vendor")).not.toBeInTheDocument();
  });

  it("a vendor on their toast: their line can go to another, and Undo leaves it there", async () => {
    server.state.vendors.push(vendorRow({ id: "ven_2", name: "Fern", quotedMinor: null }));
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    show();
    await waitFor(() => expect(figures()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    const panel = await openPanel("Fern");
    choose(panel, "bit_1");
    press(panel, "Save");
    await waitFor(() =>
      expect(server.sent.at(-1)?.body).toEqual({ vendorId: "ven_2", from: "ven_1" }),
    );
    undo("Bower & Bloom");
    await screen.findByText("Bower & Bloom");
    expect(figures()).toEqual([`In the budget: Flowers · quote ${aud(480_000)}`]);
    expect(server.state.items[0]!.vendorId).toBe("ven_2");
  });
});
