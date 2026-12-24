import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const ITEM = {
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
};

const sent = (method: string, path: RegExp) => {
  const call = authFetch.mock.calls.find(
    ([url, init]) => init?.method === method && path.test(String(url)),
  );
  return call ? JSON.parse(String(call[1].body)) : undefined;
};

beforeEach(() => {
  setCachedBudget("wed_1", {
    items: [ITEM],
    payments: [],
    budgetTotalMinor: null,
    currency: "KWD",
  });
  authFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "POST" && url.endsWith("/payments"))
      return Promise.resolve(
        json({
          payment: {
            id: "p1",
            budgetItemId: "it",
            label: "Deposit",
            amountMinor: 1_234,
            dueAt: null,
            paidAt: null,
            createdAt: 2,
          },
        }),
      );
    if (init?.method === "POST")
      return Promise.resolve(json({ item: { ...ITEM, id: "new", name: "Band" } }));
    return Promise.resolve(json({}));
  });
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetBudgetCache();
});

describe("BudgetView in a three-decimal currency", () => {
  it("adds an item with a KWD estimate from the Add to budget button", async () => {
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add item" }));
    await userEvent.fill(screen.getByRole("textbox", { name: "Item" }), "Band");
    await userEvent.fill(screen.getByLabelText("Estimate (optional)"), "1.234");
    await userEvent.click(screen.getByRole("button", { name: "Add to budget" }));
    await waitFor(() => expect(sent("POST", /\/budget\/items$/)).toBeDefined());
    expect(sent("POST", /\/budget\/items$/)).toEqual({
      category: "venue",
      name: "Band",
      estimateMinor: 1_234,
    });
  });

  it("adds a KWD payment from the Add payment button", async () => {
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    await userEvent.click(await screen.findByRole("button", { name: "Reception venue" }));
    await userEvent.fill(screen.getByLabelText("Payment"), "Deposit");
    await userEvent.fill(screen.getByLabelText("Amount"), "1.234");
    await userEvent.click(screen.getByRole("button", { name: "Add payment" }));
    await waitFor(() => expect(sent("POST", /\/payments$/)).toBeDefined());
    expect(sent("POST", /\/payments$/)).toEqual({
      label: "Deposit",
      amountMinor: 1_234,
      dueAt: null,
    });
  });

  it("refuses a half-typed number in every amount, rather than reading it as none", async () => {
    render(() => <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />);
    const refusals = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
    const refused = ["Enter an amount of zero or more."];
    const stillTyped = (label: string) =>
      screen.getByLabelText<HTMLInputElement>(label).validity.badInput;

    await userEvent.click(await screen.findByRole("button", { name: "Set a budget" }));
    await userEvent.type(screen.getByLabelText("Total budget (KWD)"), "1e{Enter}");
    expect(refusals()).toEqual(refused);
    expect(stillTyped("Total budget (KWD)")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await userEvent.click(screen.getByRole("button", { name: "Add item" }));
    await userEvent.fill(screen.getByRole("textbox", { name: "Item" }), "Band");
    await userEvent.type(screen.getByLabelText("Estimate (optional)"), "1e{Enter}");
    expect(refusals()).toEqual(refused);

    await userEvent.click(screen.getByRole("button", { name: "Reception venue" }));
    await userEvent.fill(screen.getByLabelText("Payment"), "Deposit");
    await userEvent.type(screen.getByLabelText("Amount"), "1e{Enter}");
    expect(refusals()).toEqual(refused);
    await userEvent.type(screen.getByLabelText("Quote"), "1e{Tab}");
    expect(refusals()).toEqual([...refused, ...refused]);
    expect(["Amount", "Quote"].map(stillTyped)).toEqual([true, true]);

    expect(authFetch.mock.calls.filter(([, init]) => init?.method)).toEqual([]);
  });
});
