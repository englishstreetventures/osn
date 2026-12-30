import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import {
  __resetBudgetCache,
  landBudget,
  peekCachedBudget,
  rereadBudget,
} from "../../src/lib/budget-store";
import { formatMinor } from "../../src/lib/money";
import {
  __resetVendorsCache,
  peekCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import { PanelShell } from "../test-support/panel-shell";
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

const NOON = isoToEpochMilliseconds("2026-12-24T12:00:00");

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [vendorRow({ status: "booked" })];
  server.state.budgetTotalMinor = 2_000_000;
  server.state.items = [
    lineRow({ id: "hall", category: "venue", name: "Hall hire", actualMinor: 1_000_000 }),
    lineRow({ id: "flowers", name: "Flowers", quotedMinor: 480_000 }),
    lineRow({
      id: "cake",
      category: "cake",
      name: "Cake",
      quotedMinor: null,
      estimateMinor: 70_000,
    }),
  ];
  server.state.payments = [
    paymentRow({ id: "late", budgetItemId: "hall", label: "Deposit", dueAt: "2026-12-10" }),
    paymentRow({ id: "today", budgetItemId: "hall", label: "Balance", dueAt: "2026-12-24" }),
    paymentRow({
      id: "far",
      budgetItemId: "flowers",
      label: "Flowers balance",
      dueAt: "2027-06-01",
    }),
  ];
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOON });
});

afterEach(() => {
  vi.useRealTimers();
  resetToasts();
  cleanup();
});

const WIDE = 1100;
const NARROW = 382;

async function show(
  over: { width?: number; canEdit?: boolean; vendorsOpen?: boolean } = {},
  shown = "Hall hire",
) {
  const [width, setWidth] = createSignal(over.width ?? WIDE);
  render(() => (
    <PanelShell width={width}>
      <BudgetView
        weddingId={WEDDING}
        canEdit={over.canEdit ?? true}
        canManage={over.canEdit ?? true}
        vendorsOpen={over.vendorsOpen ?? true}
      />
    </PanelShell>
  ));
  await screen.findByRole("button", { name: shown });
  return setWidth;
}

const row = (name: string) => screen.getByRole("button", { name });
const aud = (minor: number) => formatMinor(minor, "AUD", { wholeUnits: "exact" });
const FIRST_OF_JUNE = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
}).format(isoToEpochMilliseconds("2027-06-01T00:00:00"));
const side = () => within(screen.getByRole("complementary", { name: "Payments and details" }));
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const tap = (el: HTMLElement) => {
  el.focus();
  fireEvent.click(el, { detail: 1 });
};
const press = (el: HTMLElement) => {
  el.focus();
  fireEvent.click(el, { detail: 0 });
};
const opened = (name: string) => row(name).getAttribute("aria-expanded");
const figure = (which: "paid" | "agreed" | "estimated" | "left") =>
  Number(screen.getByTestId(`budget-${which}`).textContent!.replace(/[^\d.-]/g, ""));
const figures = () => [figure("paid"), figure("agreed"), figure("estimated")];
const markPaid = () =>
  screen.queryAllByRole("button", { name: /^Mark paid/ }).map((b) => b.getAttribute("aria-label"));
const paidButton = (of: RegExp) => screen.getByRole("button", { name: of });
const lastToast = () => toasts().at(-1);
const paidOnServer = (id: string) => server.state.payments.find((p) => p.id === id)?.paidAt != null;

describe("opening an item", () => {
  it("opens its details beside the list, and leaves a pointer's focus on the row", async () => {
    await show();
    tap(row("Hall hire"));
    expect(side().getByRole("heading", { name: "Hall hire" })).toBeVisible();
    expect(opened("Hall hire")).toBe("true");
    expect(row("Hall hire")).toHaveFocus();
  });

  it("takes a keyboard press to the details' heading", async () => {
    await show();
    press(row("Hall hire"));
    expect(side().getByRole("heading", { name: "Hall hire" })).toHaveFocus();
  });

  it("opens under the row when there is no room beside, with focus still on the row", async () => {
    await show({ width: NARROW });
    press(row("Hall hire"));
    expect(row("Hall hire").closest("li")).toContainElement(field("Final price"));
    expect(row("Hall hire")).toHaveFocus();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("closes on a second press and on Close, with focus on the row", async () => {
    await show();
    tap(row("Hall hire"));
    tap(row("Hall hire"));
    expect(opened("Hall hire")).toBe("false");
    expect(row("Hall hire")).toHaveFocus();
    press(row("Hall hire"));
    press(side().getByRole("button", { name: "Close" }));
    expect(opened("Hall hire")).toBe("false");
    expect(row("Hall hire")).toHaveFocus();
  });

  it("holds one item open at a time", async () => {
    await show({ width: NARROW });
    tap(row("Hall hire"));
    tap(row("Cake"));
    expect([opened("Hall hire"), opened("Cake")]).toEqual(["false", "true"]);
    expect(field("Estimate")).toHaveValue(700);
  });

  it("keeps what is typed while another row changes", async () => {
    await show();
    tap(row("Hall hire"));
    fireEvent.input(field("Notes"), { target: { value: "Ask about parking" } });
    landBudget(WEDDING, (s) => ({
      ...s,
      items: s.items.map((line) => (line.id === "cake" ? { ...line, name: "Cheese" } : line)),
    }));
    await screen.findByRole("button", { name: "Cheese" });
    expect(field("Notes")).toHaveValue("Ask about parking");
  });

  it("closes when the item goes, and hands focus to the list's heading", async () => {
    await show();
    tap(row("Hall hire"));
    field("Final price").focus();
    server.state.items = server.state.items.filter((line) => line.id !== "hall");
    await rereadBudget(WEDDING, server.authFetch);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Hall hire" })).toBeNull());
    expect(screen.queryByLabelText("Final price")).toBeNull();
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H3"));
  });

  it("shows a viewer every figure and nothing to press", async () => {
    server.state.items[0]!.notes = "Paid by Sam's parents";
    await show({ canEdit: false });
    expect(side().getByRole("heading", { name: "Payments due" })).toBeVisible();
    expect(markPaid()).toEqual([]);
    tap(row("Hall hire"));
    expect(side().getByText("Paid by Sam's parents")).toBeVisible();
    expect(side().getByText(/Balance/)).toBeVisible();
    expect(document.querySelectorAll("input, select, textarea")).toHaveLength(0);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Hall hire",
      "Flowers",
      "Cake",
      "Close",
    ]);
  });
});

describe("payments due", () => {
  it("marks one paid: it leaves the list, moves its amount to paid, and changes nothing else", async () => {
    await show();
    const before = [...figures(), figure("left")];
    press(paidButton(/Deposit/));
    expect([...figures(), figure("left")]).toEqual([
      before[0]! + 1_000,
      before[1]! - 1_000,
      before[2],
      before[3],
    ]);
    expect(markPaid().some((name) => name!.includes("Deposit"))).toBe(false);
    expect(paidButton(/Balance, Hall hire/)).toHaveFocus();
    await waitFor(() => expect(paidOnServer("late")).toBe(true));
  });

  it("hands focus to the panel's heading once the last one is paid", async () => {
    server.state.payments = [server.state.payments[0]!];
    await show();
    press(paidButton(/Deposit/));
    expect(side().getByRole("heading", { name: "Payments due" })).toHaveFocus();
  });

  it("takes it back with Undo, pressed before the first answer lands", async () => {
    await show();
    const release = server.hold("PATCH /budget/items/hall/payments/late");
    tap(paidButton(/Deposit/));
    lastToast()!.action!.onClick();
    expect(figure("paid")).toBe(0);
    await new Promise((done) => setTimeout(done, 0));
    expect(server.writes()).toHaveLength(1);
    release();
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    await waitFor(() => expect(paidOnServer("late")).toBe(false));
    expect(figure("paid")).toBe(0);
    expect(markPaid().some((name) => name!.includes("Deposit"))).toBe(true);
  });

  it("puts it back and says so when the press is refused", async () => {
    await show();
    server.refuse("PATCH /budget/items/hall/payments/late", 500);
    tap(paidButton(/Deposit/));
    await waitFor(() => expect(lastToast()?.tone).toBe("error"));
    await waitFor(() => expect(figure("paid")).toBe(0));
    expect(markPaid().some((name) => name!.includes("Deposit"))).toBe(true);
  });

  it("says so when Undo finds the payment gone", async () => {
    await show();
    tap(paidButton(/Deposit/));
    await waitFor(() => expect(paidOnServer("late")).toBe(true));
    server.state.payments = server.state.payments.filter((p) => p.id !== "late");
    toasts().at(-1)!.action!.onClick();
    await waitFor(() => expect(lastToast()?.tone).toBe("error"));
    expect(lastToast()?.message).toBe("That payment is no longer in the budget.");
    await waitFor(() =>
      expect(peekCachedBudget(WEDDING)!.payments.map((p) => p.id)).toEqual(["today", "far"]),
    );
  });

  it("adds up what is still to go out, and offers Mark paid on what is due", async () => {
    server.state.payments.push(
      paymentRow({ id: "whenever", budgetItemId: "cake", label: "Tasting", amountMinor: 5_000 }),
    );
    await show();
    expect(side().getByText(/still to go out/)).toHaveTextContent(
      `${aud(305_000)} still to go out`,
    );
    expect(side().getByText(/^Flowers balance/)).toBeVisible();
    expect(markPaid()).toEqual([
      "Mark paid: Deposit, Hall hire",
      "Mark paid: Balance, Hall hire",
      "Mark paid: Tasting, Cake",
    ]);
  });

  it("hands focus up to the one before when the last in the list is paid", async () => {
    await show();
    press(paidButton(/Balance, Hall hire/));
    expect(paidButton(/Deposit/)).toHaveFocus();
  });

  it("folds what is due later under a button where the list has no room beside it", async () => {
    await show({ width: NARROW });
    const due = within(screen.getByRole("region", { name: "Payments due" }));
    expect(due.getByRole("heading", { name: /^Later/ })).toHaveTextContent(aud(100_000));
    expect(due.queryByText(/^Flowers balance/)).toBeNull();
    fireEvent.click(due.getByRole("button", { name: "Show 1 more" }));
    expect(due.getByText(/^Flowers balance/)).toBeVisible();
    expect(due.queryByRole("button", { name: /^Show/ })).toBeNull();
  });

  it("hands focus to the later payments once their button has gone", async () => {
    await show({ width: NARROW });
    press(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByRole("heading", { name: /^Later/ })).toHaveFocus();
  });

  it.each([
    ["an editor with items", true, false, /^None yet\. Open an item to schedule/],
    ["an editor with none", true, true, /^None yet\.$/],
    ["a viewer", false, false, /^None yet\.$/],
  ])(
    "tells %s only what they can do when no payment is scheduled",
    async (_, canEdit, bare, said) => {
      server.state.payments = [];
      if (bare) server.state.items = [];
      await show({ canEdit }, bare ? "Add item" : "Hall hire");
      expect(side().getByText(/^None yet/)).toHaveTextContent(said);
    },
  );

  it("gives each of the couple's own words a direction of its own", async () => {
    server.state.items[1]!.vendorId = "ven_1";
    await show();
    const own = (el: HTMLElement) => el.closest('[dir="auto"], bdi') !== null;
    const due = () => side().getByText("Flowers balance");
    expect([row("Hall hire"), due(), side().getAllByText("Hall hire")[0]!].map(own)).toEqual([
      true,
      true,
      true,
    ]);
    expect(own(await within(row("Flowers").closest("li")!).findByText("Bower & Bloom"))).toBe(true);
    fireEvent.click(row("Hall hire"));
    const title = side().getByRole("heading", { name: "Hall hire" });
    expect([title, side().getByText("Deposit")].map(own)).toEqual([true, true]);
  });

  it("says nothing of payments on a narrow page that has none", async () => {
    server.state.payments = [];
    await show({ width: NARROW });
    expect(screen.queryByRole("region", { name: "Payments due" })).toBeNull();
  });

  it("moves a payment to overdue when its day passes on an open page", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal", "setTimeout", "clearTimeout"], now: NOON });
    render(() => (
      <PanelShell width={() => WIDE}>
        <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen />
      </PanelShell>
    ));
    await vi.advanceTimersByTimeAsync(0);
    const overdue = () =>
      side().getByRole("heading", { name: /^Overdue/ }).parentElement!.textContent;
    expect(overdue()).not.toContain("Balance");
    await vi.advanceTimersByTimeAsync(13 * 60 * 60 * 1000);
    expect(overdue()).toContain("Balance");
  });
});

describe("what an item says of its payments", () => {
  const meta = (name: string) => row(name).nextElementSibling?.textContent;
  const inDetails = (label: string) =>
    side()
      .getByRole("checkbox", { name: `${label} paid` })
      .closest("li")!;

  it("says what is late, what has been paid, and what has no date yet", async () => {
    server.state.payments[1]!.paidAt = 5;
    await show();
    expect(meta("Hall hire")).toBe(`${aud(100_000)} is 14 days late`);
    expect(meta("Flowers")).toBe(`${aud(100_000)} due ${FIRST_OF_JUNE}`);
    tap(row("Hall hire"));
    expect(inDetails("Deposit")).toHaveTextContent(/14 days late/);
    expect(inDetails("Balance")).toHaveTextContent(/BalancePaid/);
    expect(side().getByText(`${aud(800_000)} not scheduled`)).toBeVisible();
  });

  it("says when the payments come to more than the price", async () => {
    server.state.items[0]!.actualMinor = 150_000;
    await show();
    tap(row("Hall hire"));
    expect(side().getByText(`${aud(50_000)} more than the price`)).toBeVisible();
  });

  it("says Paid in full only once the whole price has gone", async () => {
    server.state.items[0]!.actualMinor = 200_000;
    server.state.payments[0]!.paidAt = 5;
    await show();
    expect(meta("Hall hire")).toBe(`${aud(100_000)} due today`);
    tap(paidButton(/Balance, Hall hire/));
    expect(meta("Hall hire")).toBe("Paid in full");
  });
});

describe("adding an item", () => {
  const add = async (name: string) => {
    tap(row("Add item"));
    fireEvent.input(field("Item"), { target: { value: name } });
    fireEvent.submit(field("Item").closest("form")!);
  };

  it("opens the new item's details", async () => {
    await show();
    await add("Lights");
    await waitFor(() => expect(opened("Lights")).toBe("true"));
    expect(side().getByRole("heading", { name: "Lights" })).toBeVisible();
    expect(side().getByRole("heading", { name: "Lights" })).toHaveFocus();
  });

  it("puts a keyboard straight into the form", async () => {
    await show();
    press(row("Add item"));
    expect(field("Item")).toHaveFocus();
  });

  it("asks for a name before it sends anything", async () => {
    await show();
    await add("  ");
    expect(side().getByText("Say what it is.")).toBeVisible();
    expect(server.writes()).toEqual([]);
  });

  it("adds one item for two presses", async () => {
    await show();
    const release = server.hold("POST /budget/items");
    await add("Lights");
    fireEvent.submit(field("Item").closest("form")!);
    release();
    await waitFor(() => expect(opened("Lights")).toBe("true"));
    expect(server.writes()).toEqual(["POST /budget/items"]);
  });

  it("opens nothing over an item opened while it was on its way", async () => {
    await show();
    const release = server.hold("POST /budget/items");
    await add("Lights");
    tap(row("Cake"));
    release();
    await screen.findByRole("button", { name: "Lights" });
    expect([opened("Cake"), opened("Lights")]).toEqual(["true", "false"]);
  });
});

describe("who is booked", () => {
  beforeEach(() => {
    server.state.items[1]!.vendorId = "ven_1";
  });

  it("holds back the three figures until vendors are read, and nothing else", async () => {
    const release = server.hold("GET /vendors");
    await show();
    expect(screen.queryByTestId("budget-agreed")).toBeNull();
    expect(figure("left")).toBe(4_500);
    expect(paidButton(/Deposit/)).toBeVisible();
    release();
    await waitFor(() => expect(figures()).toEqual([0, 14_800, 700]));
  });

  it("keeps the figures on show when an item is linked before vendors are read", async () => {
    server.state.items[1]!.vendorId = null;
    const release = server.hold("GET /vendors");
    await show();
    expect(figures()).toEqual([0, 10_000, 5_500]);
    server.state.items[1]!.vendorId = "ven_1";
    await rereadBudget(WEDDING, server.authFetch);
    expect(figures()).toEqual([0, 10_000, 5_500]);
    release();
    await waitFor(() => expect(figures()).toEqual([0, 14_800, 700]));
  });

  it("follows a booking made in My vendors, with details left open", async () => {
    server.state.vendors[0]!.status = "quoted";
    await show();
    await waitFor(() => expect(figures()).toEqual([0, 10_000, 5_500]));
    tap(row("Hall hire"));
    fireEvent.input(field("Notes"), { target: { value: "Ask about parking" } });
    setCachedVendors(WEDDING, [{ ...peekCachedVendors(WEDDING)![0]!, status: "booked" }]);
    await waitFor(() => expect(figures()).toEqual([0, 14_800, 700]));
    expect(field("Notes")).toHaveValue("Ask about parking");
  });

  it("counts quotes as estimated, and says so, when vendors cannot be read", async () => {
    server.refuse("GET /vendors", 500);
    await show();
    await waitFor(() => expect(figures()).toEqual([0, 10_000, 5_500]));
    expect(screen.getByText(/quotes count as estimated/i)).toBeVisible();
  });

  it("never reads vendors on a plan without them, though an item still names one", async () => {
    await show({ vendorsOpen: false });
    await waitFor(() => expect(figures()).toEqual([0, 10_000, 5_500]));
    expect(server.reads("/vendors")).toBe(0);
  });
});
