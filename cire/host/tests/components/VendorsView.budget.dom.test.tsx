import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, ensureBudget, invalidateBudget } from "../../src/lib/budget-store";
import { formatMinor } from "../../src/lib/money";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  lineRow,
  paymentRow,
  vendorRow,
  WEDDING,
} from "../test-support/vendor-budget-server";
import { openVendor, vendorDetails } from "../test-support/vendor-page";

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

const aud = (minor: number) => formatMinor(minor, "AUD", { wholeUnits: "exact" });

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = (canEdit = true) =>
  render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit={canEdit} />);
const open = async (name = "Bower & Bloom") => {
  await screen.findByRole("button", { name });
  openVendor(name);
};
const showOpen = async (canEdit?: boolean) => {
  show(canEdit);
  await open();
};
const showBudget = () =>
  render(() => <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen />);
const openLine = async (name = "Flowers") =>
  fireEvent.click(await screen.findByRole("button", { name }));
const named = (name = "Flowers") =>
  screen.getByRole("button", { name }).nextElementSibling?.textContent ?? null;
const deleteLine = async (name?: string) => {
  await openLine(name);
  fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
};

const toggle = async (name = "Bower & Bloom") => {
  await open(name);
  return screen.findByRole("button", { name: `Budget for ${name}` });
};
const deleteVendor = async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
};
const openPanel = async (name?: string) => {
  fireEvent.click(await toggle(name));
  return screen.findByRole("group", { name: /in the budget$/ });
};
const figures = () => screen.queryAllByTestId("vendor-budget-line").map((el) => el.textContent);
const choose = (panel: HTMLElement, value: string) =>
  fireEvent.change(within(panel).getByLabelText("Budget line"), { target: { value } });
const press = (panel: HTMLElement, name: string) =>
  fireEvent.click(within(panel).getByRole("button", { name }));
const undo = (name: string) =>
  toasts()
    .find((t) => t.action?.ariaLabel === `Undo deleting “${name}”`)!
    .action!.onClick();
const expire = () => {
  for (const { id } of toasts()) toast.dismiss(id);
};

describe("a vendor's line in the budget", () => {
  it("is made once from the vendor's quote, shown on the row, and hands focus back", async () => {
    await showOpen();
    const panel = await openPanel();
    press(panel, "Add to budget");
    await waitFor(() =>
      expect(figures()).toEqual([`In the budget: Bower & Bloom · quote ${aud(480_000)}`]),
    );
    expect(server.writes()).toEqual(["POST /vendors/ven_1/budget-lines"]);
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual([`Added to budget at ${aud(480_000)}`]),
    );
    expect(await toggle()).toHaveFocus();
    expect(await toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("sends one add for two quick presses", async () => {
    await showOpen();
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
    await showOpen(false);
    await waitFor(() =>
      expect(figures()).toEqual([
        `In the budget: Flowers · quote ${aud(480_000)} · actual ${aud(450_000)} · ${aud(100_000)} paid of ${aud(300_000)}`,
      ]),
    );
    expect(within(vendorDetails()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks about an older line in the same category before it makes another", async () => {
    server.state.items = [
      lineRow({ id: "bit_old", name: "Table flowers" }),
      lineRow({ id: "bit_hall", name: "Hall", category: "venue" }),
      lineRow({ id: "bit_taken", name: "Taken", vendorId: "ven_2" }),
    ];
    await showOpen();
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

    choose(panel, "new");
    expect(within(panel).queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load your budget/)).not.toBeInTheDocument();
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
    await showOpen();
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
    await showOpen();
    const panel = await openPanel();
    press(panel, "Unlink Flowers from Bower & Bloom");
    await waitFor(() => expect(figures()).toEqual([]));
    expect(server.state.items).toMatchObject([{ vendorId: null, quotedMinor: 480_000 }]);
    expect(server.sent.at(-1)?.body).toEqual({ vendorId: null, from: "ven_1" });
    await waitFor(() => expect(within(panel).getByLabelText("Budget line")).toHaveFocus());
  });

  it("says why a refused link was refused, keeps the panel, and reads again", async () => {
    server.state.items = [lineRow({ name: "Table flowers" })];
    await showOpen();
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
    await showOpen();
    const panel = await openPanel();
    const { items } = server.state;
    server.refuse("POST /vendors/ven_1/budget-lines", 500);
    items.push(lineRow({ id: "bit_lost", vendorId: "ven_1" }));
    press(panel, "Add to budget");
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't add that line");
  });

  it("keeps the new line when a read sent before it lands after", async () => {
    await showOpen();
    const panel = await openPanel();
    invalidateBudget(WEDDING);
    const release = server.hold("GET /budget");
    const old = ensureBudget(WEDDING, server.authFetch);
    press(panel, "Add to budget");
    await waitFor(() => expect(figures()).toHaveLength(1));
    release();
    await old;
    await waitFor(() => expect(server.reads("/budget")).toBe(3));
    expect(figures()).toHaveLength(1);
  });

  it("says the budget could not be read, and offers nothing that needs it", async () => {
    server.refuse("GET /budget", 500);
    await showOpen();
    expect(await screen.findByText(/^Couldn't load your budget/)).toBeInTheDocument();
    expect(await screen.findByText("Bower & Bloom")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Budget for/ })).not.toBeInTheDocument();
  });

  it("ties what is missing, and why it is asked, to the field", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    const panel = await openPanel();
    const line = within(panel).getByLabelText("Budget line");
    expect(line).toHaveAccessibleDescription("Link another line, or add one.");
    press(panel, "Save");
    await waitFor(() => expect(line).toHaveAttribute("aria-invalid", "true"));
    expect(line).toHaveAccessibleDescription(
      "Choose a line, or Cancel. Link another line, or add one.",
    );
    choose(panel, "new");
    await waitFor(() => expect(line).not.toHaveAttribute("aria-invalid"));
    press(panel, "Save");
    const name = await within(panel).findByLabelText("Name");
    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(
        "A second line needs a name. It starts with no quote.",
      ),
    );
    fireEvent.input(name, { target: { value: "A" } });
    await waitFor(() => expect(name).toHaveAccessibleDescription("It starts with no quote."));
  });

  it("says a chosen line that has gone is no longer free, and sends nothing", async () => {
    server.state.items = [lineRow()];
    await showOpen();
    const panel = await openPanel();
    choose(panel, "bit_1");
    server.state.items = [lineRow({ id: "bit_2", name: "Arch" })];
    invalidateBudget(WEDDING);
    await ensureBudget(WEDDING, server.authFetch);
    press(panel, "Save");
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "That line is no longer free. Choose another.",
    );
    expect(server.writes()).toEqual([]);
  });

  it("says only the pressed button is working, and holds the others", async () => {
    server.state.items = [lineRow({ name: "Hall", category: "venue" })];
    await showOpen();
    const panel = await openPanel();
    const release = server.hold("POST /vendors/ven_1/budget-lines");
    press(panel, "Add to budget");
    expect(await within(panel).findByRole("button", { name: "Adding…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    const other = within(panel).getByRole("button", { name: "Save" });
    expect(other).toHaveAttribute("aria-disabled", "true");
    choose(panel, "bit_1");
    fireEvent.click(other);
    release();
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.writes()).toHaveLength(1);
  });

  it("closes from Cancel, and from its own button, with focus on that button", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    press(await openPanel(), "Cancel");
    expect(await toggle()).toHaveFocus();
    const panel = await openPanel();
    within(panel).getByLabelText("Budget line").focus();
    fireEvent.click(await toggle());
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    expect(await toggle()).toHaveFocus();
  });

  it("offers no link when the API sends no marker for it", async () => {
    server.state.vendorLinks = false;
    await showOpen();
    await screen.findByText("Bower & Bloom");
    await waitFor(() => expect(server.reads("/budget")).toBe(1));
    expect(screen.queryByRole("button", { name: /^Budget for/ })).not.toBeInTheDocument();
  });
});

describe("an answer that comes after the page has moved on", () => {
  const fern = () => vendorRow({ id: "ven_2", name: "Fern", quotedMinor: 90_000 });
  const typed = async () => {
    const panel = await openPanel("Fern");
    choose(panel, "new");
    const name = await within(panel).findByLabelText<HTMLInputElement>("Name");
    fireEvent.input(name, { target: { value: "Arch hire" } });
    return { panel, name };
  };

  it("leaves another vendor's panel, and what is typed in it, open", async () => {
    server.state.vendors.push(fern());
    server.state.items = [lineRow({ id: "bit_f", vendorId: "ven_2", quotedMinor: 90_000 })];
    await showOpen();
    const release = server.hold("POST /vendors/ven_1/budget-lines");
    press(await openPanel(), "Add to budget");
    const { panel, name } = await typed();
    release();
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(panel).toBeInTheDocument();
    expect(name.value).toBe("Arch hire");
  });

  it("says a refusal for one vendor in a toast while another's panel is open", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 }), fern()];
    server.state.items = [
      lineRow({ vendorId: "ven_1" }),
      lineRow({ id: "bit_f", vendorId: "ven_2", quotedMinor: 90_000 }),
    ];
    await showOpen();
    server.refuse("PATCH /budget/items/bit_1", 500);
    const release = server.hold("PATCH /budget/items/bit_1");
    fireEvent.click(await screen.findByRole("button", { name: /^Use / }));
    const { panel } = await typed();
    release();
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toEqual([
        "Couldn't change that line's quote. Try again.",
      ]),
    );
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["the view has gone", () => cleanup()],
    [
      "the vendor is being deleted",
      () => fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" })),
    ],
  ])("says a refusal in a toast once %s", async (_, leave) => {
    server.state.items = [lineRow()];
    await showOpen();
    const panel = await openPanel();
    server.refuse("PUT /budget/items/bit_1/vendor", 500);
    const release = server.hold("PUT /budget/items/bit_1/vendor");
    choose(panel, "bit_1");
    press(panel, "Save");
    leave();
    release();
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toContain("Couldn't link that line. Try again."),
    );
  });
});

describe("two quotes that differ", () => {
  const notes = () => screen.queryAllByTestId("quote-difference").map((el) => el.textContent);

  it("stay as they were, and say so, when the change is refused", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    await showOpen();
    server.refuse("PATCH /budget/items/bit_1", 500);
    fireEvent.click(await screen.findByRole("button", { name: /^Use / }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(notes()).toHaveLength(1);
    expect(server.state.items[0]!.quotedMinor).toBe(420_000);
  });

  it("are both said, and the line takes theirs only when the couple press", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1", quotedMinor: 420_000 })];
    await showOpen();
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
    await showOpen();
    await waitFor(() => expect(figures()).toHaveLength(quotes.length));
    expect(notes()).toEqual(says === null ? [] : [says]);
  });

  it("offer a viewer no change", async () => {
    server.state.vendors = [vendorRow({ quotedMinor: 500_000 })];
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen(false);
    await waitFor(() => expect(notes()).toHaveLength(1));
    expect(within(vendorDetails()).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("a linked vendor edited in their row", () => {
  it("is named as they are now on their line, and the line keeps its own figures", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    showBudget();
    await openLine();
    await waitFor(() => expect(named()).toBe("Bower & Bloom"));
    fireEvent.click(screen.getByRole("button", { name: "Edit Bower & Bloom" }));
    const form = await screen.findByRole("form", { name: "Edit Bower & Bloom" });
    fireEvent.input(within(form).getByLabelText(/^vendor name/i), { target: { value: "Fern" } });
    fireEvent.input(within(form).getByLabelText(/^quote/i), { target: { value: "5000" } });
    press(form, "Save");
    await waitFor(() => expect(named()).toBe("Fern"));
    expect(screen.getAllByTestId("quote-difference").map((el) => el.textContent)).toEqual(
      Array(2).fill(
        `Their quote is ${aud(500_000)}. This line's is ${aud(480_000)}. Use ${aud(500_000)}`,
      ),
    );
    expect(server.state.items).toMatchObject([
      { name: "Flowers", vendorId: "ven_1", quotedMinor: 480_000 },
    ]);
    expect(server.writes()).toEqual(["PATCH /vendors/ven_1"]);
  });
});

describe("deleting one end of a link", () => {
  const fern = () => vendorRow({ id: "ven_2", name: "Fern", quotedMinor: null });
  const linkToFern = async () => {
    await openLine();
    const select = await screen.findByLabelText("Vendor");
    fireEvent.change(select, { target: { value: "ven_2" } });
    press(select.closest("form")!, "Save");
    await waitFor(() =>
      expect(server.sent.at(-1)).toMatchObject({ body: { vendorId: "ven_2", from: null } }),
    );
  };
  it("a vendor: the budget keeps the line, without them, and Undo links it again", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    server.state.vendors.push(fern());
    await showOpen();
    showBudget();
    await waitFor(() => expect(named()).toBe("Bower & Bloom"));
    await deleteVendor();
    await waitFor(() => expect(named()).toBeNull());
    expect(screen.getByText("Flowers")).toBeInTheDocument();
    expect(toasts().at(-1)?.message).toContain("Its budget line stays.");

    undo("Bower & Bloom");
    await waitFor(() => expect(named()).toBe("Bower & Bloom"));
    expect(server.writes()).toEqual([]);

    expire();
    await deleteVendor();
    expire();
    await waitFor(() => expect(server.writes()).toEqual(["DELETE /vendors/ven_1"]));
    expect(server.state.items).toMatchObject([{ vendorId: null, quotedMinor: 480_000 }]);
    await linkToFern();
    await waitFor(() => expect(named()).toBe("Fern"));
  });

  it("a vendor whose delete landed but was not answered: another can take the line", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    server.state.vendors.push(fern());
    await showOpen();
    await waitFor(() => expect(figures()).toHaveLength(1));
    server.refuse("DELETE /vendors/ven_1", 500);
    await deleteVendor();
    server.state.vendors = [fern()];
    server.state.items = [lineRow()];
    expire();
    await waitFor(() =>
      expect([server.reads("/vendors"), server.reads("/budget")]).toEqual([2, 2]),
    );
    await waitFor(() => expect(screen.queryByText("Bower & Bloom")).not.toBeInTheDocument());
    const panel = await openPanel("Fern");
    expect(await within(panel).findByRole("option", { name: /Flowers/ })).toBeInTheDocument();
  });

  it("a line, then Undo: it is back with its vendor, and nothing was sent", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    await deleteLine();
    await waitFor(() => expect(figures()).toEqual([]));
    undo("Flowers");
    await waitFor(() =>
      expect(figures()).toEqual([`In the budget: Flowers · quote ${aud(480_000)}`]),
    );
    expect(named()).toBe("Bower & Bloom");
    expect(server.writes()).toEqual([]);
  });

  it("both of a vendor's lines: an add sees each delete through, then makes one", async () => {
    server.state.items = [
      lineRow({ vendorId: "ven_1" }),
      lineRow({ id: "bit_2", name: "Arch", vendorId: "ven_1", createdAt: 2 }),
    ];
    await showOpen();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(2));
    await deleteLine("Flowers");
    await deleteLine("Arch");
    await waitFor(() => expect(figures()).toEqual([]));
    press(await openPanel(), "Add to budget");
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.writes()).toEqual([
      "POST /vendors/ven_1/budget-lines",
      "DELETE /budget/items/bit_1",
      "POST /vendors/ven_1/budget-lines",
      "DELETE /budget/items/bit_2",
      "POST /vendors/ven_1/budget-lines",
    ]);
    expect(server.state.items.map((line) => line.id)).toEqual(["bit_new1"]);
  });

  it("a line: it leaves the vendor's row, and an add meanwhile makes one new line", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    await deleteLine();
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
    await showOpen();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    const { authFetch } = server;
    let letDelete: (() => void) | undefined;
    server.authFetch = async (url, init) => {
      if (init?.method === "DELETE") await new Promise<void>((resolve) => (letDelete = resolve));
      return authFetch(url, init);
    };
    await deleteLine();
    expire();
    await waitFor(() => expect(letDelete).toBeDefined());
    const panel = await openPanel();
    press(panel, "Add to budget");
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    letDelete!();
    await waitFor(() => expect(figures()).toHaveLength(1));
    expect(server.state.items.map((line) => line.id)).toEqual(["bit_new1"]);
  });

  it("a line, then its vendor for good, then Undo of the line: it is back with no vendor", async () => {
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    server.state.vendors.push(fern());
    await showOpen();
    showBudget();
    await waitFor(() => expect(figures()).toHaveLength(1));
    await deleteLine();
    await deleteVendor();
    toast.dismiss(toasts().find((t) => String(t.message).includes("Bower"))!.id);
    await waitFor(() => expect(server.writes()).toEqual(["DELETE /vendors/ven_1"]));
    undo("Flowers");
    await linkToFern();
  });

  it("a vendor on their toast: their line can go to another, and Undo leaves it there", async () => {
    server.state.vendors.push(fern());
    server.state.items = [lineRow({ vendorId: "ven_1" })];
    await showOpen();
    await waitFor(() => expect(figures()).toHaveLength(1));
    await deleteVendor();
    const panel = await openPanel("Fern");
    choose(panel, "bit_1");
    press(panel, "Save");
    await waitFor(() =>
      expect(server.sent.at(-1)?.body).toEqual({ vendorId: "ven_2", from: "ven_1" }),
    );
    await waitFor(() => expect(figures()).toHaveLength(1));
    undo("Bower & Bloom");
    const detailsOf = async (name: string) => {
      await open(name);
      return within(vendorDetails());
    };
    expect((await detailsOf("Bower & Bloom")).queryByTestId("vendor-budget-line")).toBeNull();
    expect((await detailsOf("Fern")).getByTestId("vendor-budget-line")).toHaveTextContent(
      `In the budget: Flowers · quote ${aud(480_000)}`,
    );
  });
});
