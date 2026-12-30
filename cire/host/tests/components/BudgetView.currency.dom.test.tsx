import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache, peekCachedBudget, rereadBudget } from "../../src/lib/budget-store";
import {
  __resetRegistryCache,
  hasCachedRegistry,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import {
  __resetSettingsCache,
  setFreshSettings,
  settingsAccessor,
  type WeddingSettings,
} from "../../src/lib/settings-store";
import { createVendorBudgetServer, lineRow, WEDDING } from "../test-support/vendor-budget-server";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

beforeEach(() => {
  __resetBudgetCache();
  __resetSettingsCache();
  __resetRegistryCache();
  server = createVendorBudgetServer();
  server.state.items = [lineRow()];
  server.state.budgetTotalMinor = 1_000_000;
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const PUT = "PUT /budget/total";
const REASON =
  "Your wedding's currency is now JPY, so your total wasn't saved. Check the amount in JPY, then save.";
const FAILED = "Couldn't save the budget total.";
const PROFILE = {
  id: WEDDING,
  currency: "AUD",
  budgetTotalMinor: 1_000_000,
} as WeddingSettings;

const show = () => render(() => <BudgetView weddingId={WEDDING} canEdit canManage />);
const field = (currency: string) =>
  screen.findByLabelText<HTMLInputElement>(`Total budget (${currency})`);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = async (value: string, currency = "AUD") => {
  fireEvent.click(await screen.findByRole("button", { name: "Change the total" }));
  fireEvent.input(await field(currency), { target: { value } });
};
const coOwnerPicksYen = () =>
  Object.assign(server.state, { currency: "JPY", budgetTotalMinor: 900 });
const sentTotals = () => server.sent.filter((s) => s.method === "PUT").map((s) => s.body);

it("keeps what was typed when a co-owner changed the currency, says why, then saves it in the new one", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  press("Save");
  expect(await screen.findByRole("alert")).toHaveTextContent(REASON);
  const total = await field("JPY");
  expect(total).toHaveValue(40_000);
  await waitFor(() => expect(total).toHaveFocus());
  expect(peekCachedBudget(WEDDING)).toMatchObject({ currency: "JPY", budgetTotalMinor: 900 });
  expect(server.state.budgetTotalMinor).toBe(900);

  press("Save");
  await waitFor(() => expect(server.state.budgetTotalMinor).toBe(40_000));
  expect(sentTotals()).toEqual([
    { budgetTotalMinor: 4_000_000, currency: "AUD" },
    { budgetTotalMinor: 40_000, currency: "JPY" },
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByLabelText(/^Total budget/)).toBeNull();
});

it("gives the wedding's profile the new currency and total, and reads the gift list again", async () => {
  setFreshSettings(WEDDING, PROFILE);
  setCachedRegistry(WEDDING, { currency: "AUD" } as RegistrySnapshot);
  show();
  await type("40000");
  coOwnerPicksYen();
  press("Save");
  await screen.findByRole("alert");
  expect(settingsAccessor(WEDDING)()).toMatchObject({ currency: "JPY", budgetTotalMinor: 900 });
  expect(hasCachedRegistry(WEDDING)).toBe(false);
});

it("does not send a total whose currency changed under the field, until it is saved again", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  await rereadBudget(WEDDING, server.authFetch);
  const total = await field("JPY");
  press("Save");
  expect(await screen.findByRole("alert")).toHaveTextContent(REASON);
  expect(total).toHaveValue(40_000);
  expect(sentTotals()).toEqual([]);
  press("Save");
  await waitFor(() =>
    expect(sentTotals()).toEqual([{ budgetTotalMinor: 40_000, currency: "JPY" }]),
  );
});

it("keeps the form and the new currency when the budget cannot be read again", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  server.refuse("GET /budget", 500);
  press("Save");
  expect(await screen.findByText("Couldn't refresh your budget.")).toBeVisible();
  expect(screen.getByText(REASON)).toBeVisible();
  expect(await field("JPY")).toHaveValue(40_000);
  expect(peekCachedBudget(WEDDING)).toMatchObject({ currency: "JPY", budgetTotalMinor: 900 });
});

it("brings back the last of two totals saved in a row", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  const first = server.hold(PUT);
  const second = server.hold(PUT);
  press("Save");
  await type("50000");
  press("Save");
  first();
  await waitFor(() => expect(peekCachedBudget(WEDDING)!.currency).toBe("JPY"));
  expect(await screen.findByText(REASON)).toBeVisible();
  expect(await field("JPY")).toHaveValue(50_000);
  press("Cancel");
  second();
  await waitFor(() => expect(server.reads("/budget")).toBe(3));
  expect(screen.queryByText(REASON)).toBeNull();
});

it("leaves alone what is being typed in a form opened again meanwhile", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  const answer = server.hold(PUT);
  press("Save");
  await type("50000");
  answer();
  expect(await screen.findByText(REASON)).toBeVisible();
  expect(await field("JPY")).toHaveValue(50_000);
  press("Save");
  await waitFor(() => expect(server.state.budgetTotalMinor).toBe(50_000));
});

it("does not take the focus from another field", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Flowers" }));
  await type("40000");
  coOwnerPicksYen();
  const answer = server.hold(PUT);
  press("Save");
  const notes = await screen.findByLabelText("Notes");
  notes.focus();
  answer();
  expect(await field("JPY")).toHaveValue(40_000);
  expect(notes).toHaveFocus();
});

it("says so in a toast once the page has gone", async () => {
  const { unmount } = show();
  await type("40000");
  coOwnerPicksYen();
  const answer = server.hold(PUT);
  press("Save");
  unmount();
  answer();
  await waitFor(() =>
    expect(toasts().map((t) => t.message)).toEqual([
      "Your wedding's currency is now JPY, so your budget total wasn't saved.",
    ]),
  );
});

it("takes the reason down on Cancel, and opens next time at the wedding's total", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  press("Save");
  await field("JPY");
  press("Cancel");
  expect(screen.queryByText(REASON)).toBeNull();
  press("Change the total");
  expect(await field("JPY")).toHaveValue(900);
});

it.each([
  ["before", 0],
  ["after", 1],
])(
  "gives back the last total and says why when it fails %s the one before it is refused",
  async (_order, failsLast) => {
    show();
    await type("40000");
    coOwnerPicksYen();
    const first = server.hold(PUT);
    press("Save");
    await type("50000");
    server.refuse(PUT, 500);
    const second = server.hold(PUT);
    press("Save");
    const answers = failsLast ? [first, second] : [second, first];
    answers[0]!();
    await screen.findByText(failsLast ? REASON : FAILED);
    answers[1]!();
    expect(await screen.findByText(REASON)).toBeVisible();
    expect(await screen.findByText(FAILED)).toBeVisible();
    expect(await field("JPY")).toHaveValue(50_000);
  },
);

it("keeps a newer total that was saved when an old refusal arrives after it", async () => {
  setFreshSettings(WEDDING, PROFILE);
  show();
  await type("40000");
  coOwnerPicksYen();
  const old = server.hold(PUT);
  press("Save");
  await rereadBudget(WEDDING, server.authFetch);
  await type("50000", "JPY");
  press("Save");
  await waitFor(() => expect(settingsAccessor(WEDDING)()?.budgetTotalMinor).toBe(50_000));
  server.refuse("GET /budget", 500);
  old();
  expect(await screen.findByText("Couldn't refresh your budget.")).toBeVisible();
  const saved = { currency: "JPY", budgetTotalMinor: 50_000 };
  expect(peekCachedBudget(WEDDING)).toMatchObject(saved);
  expect(settingsAccessor(WEDDING)()).toMatchObject(saved);
  expect(screen.queryByText(REASON)).toBeNull();
  expect(screen.queryByLabelText(/^Total budget/)).toBeNull();
});

it("treats any other 409 as a save that failed", async () => {
  show();
  await type("40000");
  server.refuse(PUT, 409, { error: "something_else" });
  press("Save");
  expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
  await waitFor(() =>
    expect(peekCachedBudget(WEDDING)).toMatchObject({
      currency: "AUD",
      budgetTotalMinor: 1_000_000,
    }),
  );
});

it("puts the focus in the field when nothing else has it", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  const answer = server.hold(PUT);
  press("Save");
  screen.getByRole("button", { name: "Change the total" }).blur();
  expect(document.body).toHaveFocus();
  answer();
  const total = await field("JPY");
  await waitFor(() => expect(total).toHaveFocus());
});

it("describes the field by the reason and by its own error, and clears both on a good save", async () => {
  show();
  await type("40000");
  coOwnerPicksYen();
  press("Save");
  const total = await field("JPY");
  expect(total).toHaveAccessibleDescription(`Error: ${REASON}`);

  fireEvent.input(total, { target: { value: "-5" } });
  press("Save");
  const wrong = "Enter an amount of zero or more.";
  await waitFor(() => expect(total).toHaveAccessibleDescription(`${wrong} Error: ${REASON}`));
  expect(screen.getByText(wrong)).toBeVisible();
  expect(screen.getByText(REASON)).toBeVisible();
  expect(sentTotals()).toHaveLength(1);

  fireEvent.input(total, { target: { value: "50000" } });
  press("Save");
  await waitFor(() => expect(server.state.budgetTotalMinor).toBe(50_000));
  expect(screen.queryByRole("alert")).toBeNull();
});
