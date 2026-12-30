import { resetToasts } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import {
  __resetBudgetCache,
  type BudgetSnapshot,
  setCachedBudget,
} from "../../src/lib/budget-store";
import {
  __resetSettingsCache,
  ensureSettingsLoaded,
  settingsAccessor,
} from "../../src/lib/settings-store";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const redirectToLoginMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, redirectToLogin: redirectToLoginMock };
});

const snap = (over: Partial<BudgetSnapshot>): BudgetSnapshot => ({
  items: [],
  payments: [],
  budgetTotalMinor: null,
  currency: "AUD",
  ...over,
});

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const openItem = press;
const openAddForm = async () => {
  await press("Add item");
  return screen.getByRole("textbox", { name: "Item" });
};
const openTotal = () => press("Change the total");
const perHeadToggle = () => screen.getByRole("button", { name: /per head$/ });

afterEach(() => {
  resetToasts();
  cleanup();
});

beforeEach(() => {
  __resetBudgetCache();
  __resetSettingsCache();
  authFetch.mockReset();
  redirectToLoginMock.mockReset();
});

describe("BudgetView", () => {
  it("totals each service on its own, and shows no section for an empty one", async () => {
    const item = (id: string, category: "venue" | "catering", estimateMinor: number) => ({
      id,
      weddingId: "wed_1",
      category,
      name: `Item ${id}`,
      estimateMinor,
      quotedMinor: null,
      actualMinor: null,
      notes: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    setCachedBudget(
      "wed_1",
      snap({
        items: [
          item("a", "venue", 120_000),
          item("c", "venue", 50_000),
          item("b", "catering", 30_000),
        ],
      }),
    );
    authFetch.mockReturnValue(new Promise(() => {}));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await screen.findByText("Item a");

    const catering = screen.getByRole("heading", { name: "Catering" }).closest("section")!;
    expect(screen.getByTestId("budget-sum-venue")).toHaveTextContent(/^\S*1,700$/);
    expect(catering).toHaveTextContent(/\S*300estimate$/);
    expect(screen.queryByRole("heading", { name: "Photography" })).not.toBeInTheDocument();

    await openItem("Item b");
    fireEvent.click(within(catering).getByRole("button", { name: "Delete item" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Catering" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("heading", { name: "Venue" })).toBeInTheDocument();
  });

  it("says there are no items when the budget is empty", async () => {
    setCachedBudget("wed_1", snap({ items: [] }));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    expect(await screen.findByText("No budget items yet")).toBeInTheDocument();
    expect(screen.getByText("No total set")).toBeInTheDocument();
    expect(screen.queryByTestId("budget-bar")).toBeNull();
  });

  it("hides the add-item form for a viewer (read-only)", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        items: [
          {
            id: "a",
            weddingId: "wed_1",
            category: "venue",
            name: "Reception venue",
            estimateMinor: null,
            quotedMinor: null,
            actualMinor: null,
            notes: null,
            sortOrder: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={false} canManage={false} />);
    await screen.findByText("Reception venue");
    expect(screen.queryByRole("button", { name: /add item/i })).not.toBeInTheDocument();
  });

  it("keeps each service's rows in their own section, in their stored order", async () => {
    const item = (
      id: string,
      category: BudgetSnapshot["items"][number]["category"],
      name: string,
      sortOrder: number,
    ): BudgetSnapshot["items"][number] => ({
      id,
      weddingId: "wed_1",
      category,
      name,
      estimateMinor: 100000,
      quotedMinor: null,
      actualMinor: null,
      notes: null,
      sortOrder,
      createdAt: 1,
      updatedAt: 1,
    });
    setCachedBudget(
      "wed_1",
      snap({
        items: [
          item("d", "catering", "Cake", 4),
          item("a", "venue", "Reception venue", 0),
          item("b", "venue", "Ceremony hire", 1),
          item("c", "catering", "Caterer", 0),
        ],
      }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await screen.findByText("Reception venue");

    const namesIn = (service: string) =>
      within(screen.getByTestId(`budget-${service}`))
        .getAllByRole("button")
        .map((row) => row.getAttribute("data-pick"));
    expect(namesIn("venue")).toEqual(["a", "b"]);
    expect(namesIn("catering")).toEqual(["c", "d"]);
  });

  it("a refused reload after a failed mutation clears the rows and shows the refresh error", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        items: [
          {
            id: "a",
            weddingId: "wed_1",
            category: "venue",
            name: "Reception venue",
            estimateMinor: null,
            quotedMinor: null,
            actualMinor: null,
            notes: null,
            sortOrder: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    authFetch
      .mockResolvedValueOnce(new Response("fail", { status: 500 }))
      .mockResolvedValueOnce(new Response("fail", { status: 500 }));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await screen.findByText("Reception venue");

    fireEvent.input(await openAddForm(), { target: { value: "Cake" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to budget" }));

    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh your budget."),
    );
    expect(screen.queryByText("Reception venue")).not.toBeInTheDocument();
  });
});

describe("BudgetView — per-head lines", () => {
  const EVENTS = [
    { id: "evt_ceremony", name: "Ceremony" },
    { id: "evt_reception", name: "Reception" },
  ];
  const row = (over: Partial<BudgetSnapshot["items"][number]> = {}) => ({
    id: "ph",
    weddingId: "wed_1",
    category: "catering",
    name: "Dinner",
    estimateMinor: null,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    unitPriceMinor: 5_000,
    eventIds: null,
    headcount: { expected: 120, confirmed: 80 },
    ...over,
  });
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("offers no per-head control against an API that does not send the event list", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        items: [
          row({
            unitPriceMinor: undefined,
            headcount: undefined,
            eventIds: undefined,
            estimateMinor: 1_000,
          }),
        ],
      }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    expect(screen.getByLabelText("Estimate")).toHaveValue(10);
    expect(screen.queryByRole("button", { name: /per head/ })).not.toBeInTheDocument();
    expect(authFetch).not.toHaveBeenCalled();
  });

  it("shows a per-head line's computed estimate read-only, and counts it in the totals", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS, rsvpsClosed: false }));
    authFetch.mockReturnValue(new Promise(() => {}));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    expect(screen.getByTestId("per-head-summary")).toHaveTextContent(/120 expected/);
    expect(screen.queryByLabelText("Estimate")).not.toBeInTheDocument();
    expect(screen.getByText("Estimate").parentElement).toHaveTextContent(/^Estimate\S*6,000$/);
    expect(screen.getByLabelText("Quote")).toBeInTheDocument();
    expect(screen.getByTestId("budget-estimated")).toHaveTextContent(/^\S*6,000$/);
  });

  it("refetches on open when the cached budget holds a per-head line", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch.mockResolvedValueOnce(
      json(
        snap({
          items: [row({ headcount: { expected: 130, confirmed: 90 } })],
          events: EVENTS,
          rsvpsClosed: false,
        }),
      ),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={false} canManage={false} />);
    await openItem("Dinner");
    await waitFor(() =>
      expect(screen.getByTestId("per-head-summary")).toHaveTextContent(/130 expected/),
    );
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it("saves the price and events from the per-head panel and folds the returned row", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        items: [row({ unitPriceMinor: null, headcount: null, estimateMinor: 900 })],
        events: EVENTS,
      }),
    );
    authFetch.mockResolvedValueOnce(
      json({
        item: row({
          unitPriceMinor: 2_000,
          eventIds: ["evt_reception"],
          headcount: { expected: 40, confirmed: 10 },
        }),
      }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    fireEvent.click(perHeadToggle());
    fireEvent.input(screen.getByLabelText(/Price per head \(AUD\)/), { target: { value: "20" } });
    fireEvent.click(screen.getByLabelText("Only these events"));
    fireEvent.click(screen.getByLabelText("Reception"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/budget\/items\/ph$/);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({
      perHead: { unitPriceMinor: 2_000, eventIds: ["evt_reception"] },
    });
    await waitFor(() =>
      expect(screen.getByTestId("per-head-summary")).toHaveTextContent(/per head at Reception/),
    );
    expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument();
  });

  it("turns a line back to a fixed amount, keeping what it came to", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS, rsvpsClosed: true }));
    authFetch
      .mockResolvedValueOnce(json(snap({ items: [row()], events: EVENTS, rsvpsClosed: true })))
      .mockResolvedValueOnce(
        json({ item: row({ unitPriceMinor: null, headcount: null, estimateMinor: 400_000 }) }),
      );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(perHeadToggle());
    fireEvent.click(screen.getByRole("button", { name: "Use a fixed amount" }));
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(authFetch.mock.calls[1]![1].body)).toEqual({
      perHead: null,
      estimateMinor: 400_000,
    });
    await waitFor(() => expect(screen.queryByTestId("per-head-summary")).not.toBeInTheDocument());
  });

  it("gives a viewer the summary but no per-head editor", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch.mockReturnValue(new Promise(() => {}));
    render(() => <BudgetView weddingId="wed_1" canEdit={false} canManage={false} />);
    await openItem("Dinner");
    expect(screen.getByTestId("per-head-summary")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /per head/ })).not.toBeInTheDocument();
  });

  it("keeps the panel open with an error when a per-head save is refused, and reloads", async () => {
    const fixed = row({ unitPriceMinor: null, headcount: null, estimateMinor: 900 });
    setCachedBudget("wed_1", snap({ items: [fixed], events: EVENTS }));
    authFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "unknown_event" }), { status: 400 }),
      )
      .mockResolvedValueOnce(json(snap({ items: [fixed], events: EVENTS })));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    fireEvent.click(perHeadToggle());
    fireEvent.input(screen.getByLabelText(/Price per head \(AUD\)/), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
    expect(String(authFetch.mock.calls[1]![0])).toMatch(/\/budget$/);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the price per head.");
    expect(screen.getByTestId("per-head-panel")).toBeInTheDocument();
  });

  it("sends the organiser to sign in when a per-head save answers 401", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch
      .mockResolvedValueOnce(json(snap({ items: [row()], events: EVENTS })))
      .mockResolvedValueOnce(new Response("", { status: 401 }));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(perHeadToggle());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalled());
  });

  it("clears a cached per-head budget when the refetch on open is refused", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    render(() => <BudgetView weddingId="wed_1" canEdit={false} canManage={false} />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your budget."),
    );
    expect(screen.queryByText("Dinner")).not.toBeInTheDocument();
  });

  it("opens and closes the per-head panel from its toggle and from Cancel", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch.mockReturnValue(new Promise(() => {}));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    const toggle = perHeadToggle();
    fireEvent.click(toggle);
    expect(screen.getByTestId("per-head-panel")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("puts focus back on the toggle when Cancel closes the panel", async () => {
    setCachedBudget("wed_1", snap({ items: [row()], events: EVENTS }));
    authFetch.mockReturnValue(new Promise(() => {}));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    const toggle = perHeadToggle();
    fireEvent.click(toggle);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(toggle);
  });

  it("puts focus on the toggle when a save closes the panel", async () => {
    const fixed = row({ unitPriceMinor: null, headcount: null, estimateMinor: 900 });
    setCachedBudget("wed_1", snap({ items: [fixed], events: EVENTS }));
    authFetch.mockResolvedValueOnce(
      json({ item: row({ unitPriceMinor: 2_000, headcount: { expected: 40, confirmed: 10 } }) }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    fireEvent.click(perHeadToggle());
    fireEvent.input(screen.getByLabelText(/Price per head \(AUD\)/), { target: { value: "20" } });
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);

    await waitFor(() => expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument());
    expect(document.activeElement).toBe(perHeadToggle());
  });

  it("leaves focus where it went while a save was on its way", async () => {
    const fixed = row({ unitPriceMinor: null, headcount: null, estimateMinor: 900 });
    const other = { ...fixed, id: "band", name: "Band" };
    setCachedBudget("wed_1", snap({ items: [fixed, other], events: EVENTS }));
    let answer!: (res: Response) => void;
    authFetch.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Dinner");
    fireEvent.click(perHeadToggle());
    fireEvent.input(screen.getByLabelText(/Price per head \(AUD\)/), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const elsewhere = screen.getByRole("button", { name: "Band" });
    elsewhere.focus();

    answer(json({ item: row({ unitPriceMinor: 2_000 }) }));
    await waitFor(() => expect(screen.queryByTestId("per-head-panel")).not.toBeInTheDocument());
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe("BudgetView — amounts in the wedding's currency", () => {
  const CURRENCIES = [
    { currency: "JPY", typed: "50000", minor: 50_000 },
    { currency: "AUD", typed: "12.34", minor: 1_234 },
    { currency: "KWD", typed: "1.234", minor: 1_234 },
  ] as const;

  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const line = (over: Partial<BudgetSnapshot["items"][number]> = {}) => ({
    id: "it",
    weddingId: "wed_1",
    category: "venue",
    name: "Reception venue",
    estimateMinor: null,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
  const formOf = (el: HTMLElement) => el.closest("form")!;
  const sentBody = (call: number) => JSON.parse(authFetch.mock.calls[call]![1].body);

  describe.each(CURRENCIES)("in $currency", ({ currency, typed, minor }) => {
    it("adds a fixed line's estimate", async () => {
      setCachedBudget("wed_1", snap({ currency, items: [] }));
      authFetch.mockResolvedValueOnce(json({ item: line({ estimateMinor: minor }) }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      fireEvent.input(await openAddForm(), { target: { value: "Reception venue" } });
      const estimate = screen.getByLabelText("Estimate (optional)");
      fireEvent.input(estimate, { target: { value: typed } });
      fireEvent.submit(formOf(estimate));
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({
        category: "venue",
        name: "Reception venue",
        estimateMinor: minor,
      });
    });

    it("shows each stored figure in its cell and saves what is typed there", async () => {
      const twice = 2 * minor;
      const stored = line({ estimateMinor: twice, quotedMinor: twice, actualMinor: twice });
      setCachedBudget("wed_1", snap({ currency, items: [stored] }));
      authFetch.mockImplementation(async (_url: string, init: RequestInit) =>
        json({ item: { ...stored, ...JSON.parse(String(init.body)) } }),
      );
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");

      const cells = [
        ["Estimate", "estimateMinor"],
        ["Quote", "quotedMinor"],
        ["Final price", "actualMinor"],
      ] as const;
      for (const [label] of cells) {
        expect(screen.getByLabelText(label)).toHaveValue(2 * Number(typed));
      }
      for (const [k, [label, field]] of cells.entries()) {
        fireEvent.change(screen.getByLabelText(label), { target: { value: typed } });
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(k + 1));
        expect(sentBody(k)).toEqual({ [field]: minor });
      }
    });

    it("adds a payment", async () => {
      setCachedBudget("wed_1", snap({ currency, items: [line()] }));
      authFetch.mockResolvedValueOnce(
        json({
          payment: {
            id: "p1",
            budgetItemId: "it",
            label: "Deposit",
            amountMinor: minor,
            dueAt: null,
            paidAt: null,
            createdAt: 2,
          },
        }),
      );
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");
      fireEvent.input(screen.getByLabelText("Payment"), { target: { value: "Deposit" } });
      const amount = screen.getByLabelText("Amount");
      fireEvent.input(amount, { target: { value: typed } });
      fireEvent.submit(formOf(amount));
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ label: "Deposit", amountMinor: minor, dueAt: null });
      expect(screen.getByLabelText("Payment")).toHaveValue("");
      expect(amount).toHaveValue(null);
    });

    it("opens the budget total at its stored figure and saves what is typed", async () => {
      setCachedBudget("wed_1", snap({ currency, budgetTotalMinor: minor }));
      authFetch.mockResolvedValueOnce(json({}));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openTotal();
      const total = screen.getByLabelText(`Total budget (${currency})`);
      expect(total).toHaveValue(Number(typed));
      fireEvent.input(total, { target: { value: "" } });
      fireEvent.input(total, { target: { value: typed } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ budgetTotalMinor: minor, currency });
    });
  });

  it("rounds an amount typed with more decimals than the currency has", async () => {
    const stored = line({ quotedMinor: 1 });
    authFetch.mockImplementation(async (_url: string, init: RequestInit) =>
      json({ item: { ...stored, ...JSON.parse(String(init.body)) } }),
    );
    for (const [currency, typed, minor] of [
      ["JPY", "1.5", 2],
      ["AUD", "12.345", 1_235],
      ["KWD", "1.2345", 1_235],
    ] as const) {
      __resetBudgetCache();
      authFetch.mockClear();
      setCachedBudget("wed_1", snap({ currency, items: [stored] }));
      const { unmount } = render(() => (
        <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />
      ));
      await openItem("Reception venue");
      fireEvent.change(screen.getByLabelText("Quote"), { target: { value: typed } });
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ quotedMinor: minor });
      unmount();
    }
  });

  it("lets every money input take as many decimals as the currency has", async () => {
    setCachedBudget(
      "wed_1",
      snap({ currency: "KWD", items: [line({ estimateMinor: 1_234 })], budgetTotalMinor: 5_000 }),
    );
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openTotal();
    const amounts = () =>
      screen.getAllByRole("spinbutton").map((input) => input.getAttribute("step"));
    await press("Add item");
    expect(amounts()).toEqual(["any", "any"]);
    await openItem("Reception venue");
    expect(amounts()).toEqual(["any", "any", "any", "any", "any"]);
  });

  describe("cleared and refused amounts", () => {
    it("saves a cleared cell as no amount, and refuses a negative one", async () => {
      const stored = line({ quotedMinor: 1_000 });
      setCachedBudget("wed_1", snap({ items: [stored] }));
      authFetch.mockResolvedValueOnce(json({ item: { ...stored, quotedMinor: null } }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");

      fireEvent.change(screen.getByLabelText("Quote"), { target: { value: "-5" } });
      expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount of zero or more.");
      expect(screen.getByLabelText("Quote")).toHaveValue(-5);
      expect(authFetch).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText("Quote"), { target: { value: "" } });
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ quotedMinor: null });
    });

    it("clears the budget total, and refuses a negative one", async () => {
      setCachedBudget("wed_1", snap({ budgetTotalMinor: 500_000 }));
      authFetch.mockResolvedValueOnce(json({}));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openTotal();
      const total = screen.getByLabelText("Total budget (AUD)");

      expect(total).toHaveValue(5000);
      fireEvent.input(total, { target: { value: "-1" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount of zero or more.");
      expect(total).toHaveValue(-1);
      expect(authFetch).not.toHaveBeenCalled();

      fireEvent.input(total, { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ budgetTotalMinor: null, currency: "AUD" });
    });

    it("writes a saved total onto the cached wedding profile the Overview reads", async () => {
      await ensureSettingsLoaded("wed_1", async () => ({
        id: "wed_1",
        slug: "wed-1",
        displayName: "Wed 1",
        weddingMonth: null,
        weddingDate: null,
        guestCountEstimate: null,
        currency: "AUD",
        budgetTotalMinor: 500_000,
        rsvpDeadline: null,
        rsvpDeadlineTimezone: null,
      }));
      setCachedBudget("wed_1", snap({ budgetTotalMinor: 500_000 }));
      authFetch.mockResolvedValueOnce(json({}));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openTotal();
      fireEvent.input(screen.getByLabelText("Total budget (AUD)"), { target: { value: "7000" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(settingsAccessor("wed_1")()?.budgetTotalMinor).toBe(700_000));
      expect(screen.getByRole("button", { name: "Change the total" })).toHaveFocus();
    });

    it("closes the budget total on Cancel, keeping the saved one and sending nothing", async () => {
      setCachedBudget("wed_1", snap({ budgetTotalMinor: 500_000 }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openTotal();
      fireEvent.input(screen.getByLabelText("Total budget (AUD)"), { target: { value: "1" } });

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByLabelText("Total budget (AUD)")).toBeNull();
      expect(screen.getByRole("button", { name: "Change the total" })).toHaveFocus();
      expect(screen.getByTestId("budget-left").parentElement).toHaveTextContent(/5,000 left/);
      expect(authFetch).not.toHaveBeenCalled();
    });

    it("refuses a negative estimate and sends nothing", async () => {
      setCachedBudget("wed_1", snap({ items: [] }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      fireEvent.input(await openAddForm(), { target: { value: "Reception venue" } });
      const estimate = screen.getByLabelText("Estimate (optional)");
      fireEvent.input(estimate, { target: { value: "-5" } });
      fireEvent.submit(formOf(estimate));
      expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount of zero or more.");
      expect(authFetch).not.toHaveBeenCalled();
    });

    it("refuses a payment with no amount, keeping what was typed", async () => {
      setCachedBudget("wed_1", snap({ items: [line()] }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");
      const label = screen.getByLabelText("Payment");
      fireEvent.input(label, { target: { value: "Deposit" } });
      fireEvent.submit(formOf(label));
      expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount.");
      expect(authFetch).not.toHaveBeenCalled();
      expect(label).toHaveValue("Deposit");
    });

    it("refuses a positive amount below the smallest unit in every money input, naming it", async () => {
      setCachedBudget(
        "wed_1",
        snap({ currency: "JPY", budgetTotalMinor: 500_000, items: [line()] }),
      );
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      const tooSmall = /Amounts between 0 and (¥|JPY ?)1 are not allowed\./;

      await openItem("Reception venue");
      const price = screen.getByLabelText("Final price");
      fireEvent.change(price, { target: { value: "0.4" } });
      expect(screen.getByRole("alert")).toHaveTextContent(tooSmall);
      fireEvent.change(price, { target: { value: "" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      fireEvent.input(screen.getByLabelText("Payment"), { target: { value: "Deposit" } });
      const amount = screen.getByLabelText("Amount");
      fireEvent.input(amount, { target: { value: "0.4" } });
      fireEvent.submit(formOf(amount));
      expect(screen.getByRole("alert")).toHaveTextContent(tooSmall);

      fireEvent.input(await openAddForm(), { target: { value: "Cake" } });
      const estimate = screen.getByLabelText("Estimate (optional)");
      fireEvent.input(estimate, { target: { value: "0.4" } });
      fireEvent.submit(formOf(estimate));
      expect(screen.getByRole("alert")).toHaveTextContent(tooSmall);

      await press("Add item");
      await openTotal();
      fireEvent.input(screen.getByLabelText("Total budget (JPY)"), { target: { value: "0.4" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert")).toHaveTextContent(tooSmall);

      expect(authFetch).not.toHaveBeenCalled();
    });

    it("still saves a typed 0", async () => {
      const stored = line();
      setCachedBudget("wed_1", snap({ currency: "JPY", items: [stored] }));
      authFetch.mockResolvedValueOnce(json({ item: { ...stored, actualMinor: 0 } }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");
      fireEvent.change(screen.getByLabelText("Final price"), { target: { value: "0" } });
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
      expect(sentBody(0)).toEqual({ actualMinor: 0 });
    });

    it("says both when a payment has no name and too small an amount", async () => {
      setCachedBudget("wed_1", snap({ currency: "JPY", items: [line()] }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");
      const amount = screen.getByLabelText("Amount");
      fireEvent.input(amount, { target: { value: "0.4" } });
      fireEvent.submit(formOf(amount));
      const said = screen.getAllByRole("alert").map((alert) => alert.textContent);
      expect(said).toHaveLength(2);
      expect(said[0]).toBe("Give it a name, such as Deposit.");
      expect(said[1]).toMatch(/^Amounts between 0 and/);
      expect(authFetch).not.toHaveBeenCalled();
    });

    it("refuses a payment with no label, keeping the amount", async () => {
      setCachedBudget("wed_1", snap({ items: [line()] }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await openItem("Reception venue");
      const amount = screen.getByLabelText("Amount");
      fireEvent.input(amount, { target: { value: "100" } });
      fireEvent.submit(formOf(amount));
      expect(screen.getByRole("alert")).toHaveTextContent("Give it a name, such as Deposit.");
      expect(authFetch).not.toHaveBeenCalled();
      expect(amount).toHaveValue(100);
    });
  });

  describe("a payment the server refuses", () => {
    const submitPayment = async () => {
      await openItem("Reception venue");
      fireEvent.input(screen.getByLabelText("Payment"), { target: { value: "Deposit" } });
      const amount = screen.getByLabelText("Amount");
      fireEvent.input(amount, { target: { value: "100" } });
      fireEvent.submit(formOf(amount));
    };

    it("says so and reloads the budget", async () => {
      setCachedBudget("wed_1", snap({ items: [line()] }));
      authFetch
        .mockResolvedValueOnce(new Response("fail", { status: 500 }))
        .mockResolvedValueOnce(json(snap({ items: [line()] })));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await submitPayment();
      await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2));
      expect(String(authFetch.mock.calls[1]![0])).toMatch(/\/budget$/);
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add that payment.");
      expect(screen.getByLabelText("Payment")).toHaveValue("Deposit");
      expect(screen.getByLabelText("Amount")).toHaveValue(100);
    });

    it("sends the organiser to sign in on a 401", async () => {
      setCachedBudget("wed_1", snap({ items: [line()] }));
      authFetch.mockResolvedValueOnce(new Response("", { status: 401 }));
      render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
      await submitPayment();
      await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalled());
    });
  });
});

describe("BudgetView — a session that has ended", () => {
  const item = {
    id: "it",
    weddingId: "wed_1",
    category: "venue" as const,
    name: "Reception venue",
    estimateMinor: null,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const deposit = {
    id: "p1",
    budgetItemId: "it",
    label: "Deposit",
    amountMinor: 50_000,
    dueAt: null,
    paidAt: null,
    createdAt: 2,
  };
  const button = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it.each([
    [
      "adding an item",
      async () => {
        fireEvent.input(await openAddForm(), { target: { value: "Cake" } });
        button("Add to budget");
      },
    ],
    [
      "deleting a payment",
      async () => {
        await openItem("Reception venue");
        button("Delete payment: Deposit");
      },
    ],
    [
      "saving the total",
      async () => {
        await openTotal();
        button("Save");
      },
    ],
  ])("goes to sign-in from %s", async (_, write) => {
    setCachedBudget("wed_1", snap({ items: [item], payments: [deposit], budgetTotalMinor: 1_000 }));
    authFetch.mockResolvedValue(new Response("", { status: 401 }));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await screen.findByRole("button", { name: "Reception venue" });
    await write();
    await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalledTimes(1));
    expect(authFetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("BudgetView — deleting a payment", () => {
  const item = {
    id: "it",
    weddingId: "wed_1",
    category: "venue" as const,
    name: "Reception venue",
    estimateMinor: null,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const payment = {
    id: "p1",
    budgetItemId: "it",
    label: "Deposit",
    amountMinor: 50_000,
    dueAt: null,
    paidAt: null,
    createdAt: 2,
  };

  it("moves focus on from a deleted payment to the next one, then to the label field", async () => {
    const balance = { ...payment, id: "p2", label: "Balance", createdAt: 3 };
    const final = { ...payment, id: "p3", label: "Final", createdAt: 4 };
    setCachedBudget("wed_1", snap({ items: [item], payments: [payment, balance, final] }));
    authFetch.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await openItem("Reception venue");

    const amount = screen.getByRole("spinbutton", { name: "Amount" });
    amount.focus();
    let [cross] = screen.getAllByRole("button", { name: /^Delete payment/ });
    fireEvent.click(cross!);
    expect(screen.queryByRole("checkbox", { name: "Deposit paid" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(amount);

    [cross] = screen.getAllByRole("button", { name: /^Delete payment/ });
    cross!.focus();
    fireEvent.click(cross!);
    expect(screen.queryByRole("checkbox", { name: "Balance paid" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "Final paid" }));

    [cross] = screen.getAllByRole("button", { name: /^Delete payment/ });
    cross!.focus();
    fireEvent.click(cross!);
    expect(screen.queryByRole("button", { name: /^Delete payment/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Payment" }));
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(3));
  });
});
