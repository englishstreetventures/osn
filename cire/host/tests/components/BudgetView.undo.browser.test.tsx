import { resetToasts, toast, Toaster, toasts } from "@shared/toast";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, redirectToLogin } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  redirectToLogin: vi.fn(),
}));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin,
}));

import { AuthExpiredError } from "@shared/rp-auth";

import BudgetView from "../../src/components/BudgetView";
import {
  __resetBudgetCache,
  type BudgetItemRow,
  type BudgetSnapshot,
  type PaymentRow,
  setCachedBudget,
} from "../../src/lib/budget-store";

const item = (id: string, name: string, sortOrder: number): BudgetItemRow => ({
  id,
  weddingId: "wed_1",
  category: "venue",
  name,
  estimateMinor: 100_000,
  quotedMinor: null,
  actualMinor: null,
  notes: null,
  sortOrder,
  createdAt: 1,
  updatedAt: 1,
});

const payment = (id: string, budgetItemId: string): PaymentRow => ({
  id,
  budgetItemId,
  label: "Deposit",
  amountMinor: 20_000,
  dueAt: null,
  paidAt: null,
  createdAt: 1,
});

const snapshot = (): BudgetSnapshot => ({
  items: [item("a", "Reception venue", 0), item("b", "Ceremony hire", 1), item("c", "Marquee", 2)],
  payments: [payment("p0", "a"), payment("p1", "b")],
  budgetTotalMinor: null,
  currency: "AUD",
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let server: BudgetSnapshot;
let refuse: Set<string>;
let gone: Set<string>;
let expired: Set<string>;
const deleteCalls = () =>
  authFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "DELETE");
const deletes = () => deleteCalls().map(([url]) => String(url));
const ITEM_URL = "https://api.test/api/organiser/weddings/wed_1/budget/items/";

beforeEach(() => {
  __resetBudgetCache();
  server = snapshot();
  refuse = new Set();
  gone = new Set();
  expired = new Set();
  redirectToLogin.mockReset();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const one = /\/budget\/items\/([^/]+)$/.exec(url);
    if (init?.method === "DELETE" && one) {
      if (expired.has(one[1]!)) throw new AuthExpiredError();
      if (refuse.has(one[1]!)) return json({ error: "nope" }, 500);
      if (gone.has(one[1]!)) return json({ error: "not_found" }, 404);
      server = {
        ...server,
        items: server.items.filter((line) => line.id !== one[1]),
        payments: server.payments.filter((p) => p.budgetItemId !== one[1]),
      };
      return json({ ok: true });
    }
    if (!init?.method && url.endsWith("/budget")) return json(server);
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
  setCachedBudget("wed_1", snapshot());
});

afterEach(() => {
  resetToasts();
  cleanup();
});

function mount() {
  render(() => (
    <>
      <div style={{ padding: "16px" }}>
        <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />
      </div>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
}

const names = () =>
  [...(screen.queryByTestId("budget-venue")?.querySelectorAll("[data-pick]") ?? [])].map(
    (button) => button.textContent,
  );
const row = (name: string) => screen.getByRole("button", { name });
const nextPayment = (name: string) => row(name).nextElementSibling?.textContent;
const deleteButton = () => screen.getByRole("button", { name: "Delete item" });
const deleteLine = async (name: string) => {
  await userEvent.click(row(name));
  await userEvent.click(deleteButton());
};
const toastOf = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".ui-toast")].find(
    (el) => el.querySelector(".ui-toast__message")?.textContent === `Deleted “${name}”`,
  )!;
const expire = (name: string) =>
  toast.dismiss(toasts().find((t) => t.message === `Deleted “${name}”`)!.id);

describe("deleting a budget line", () => {
  it("Undo puts the line and its payments back where they stood, and nothing is deleted", async () => {
    const [reception, ceremony, marquee] = snapshot().items;
    setCachedBudget("wed_1", {
      ...snapshot(),
      items: [{ ...reception!, sortOrder: 1 }, { ...ceremony!, sortOrder: 0 }, marquee!],
    });
    mount();
    await screen.findByText("Ceremony hire");
    expect(names()).toEqual(["Ceremony hire", "Reception venue", "Marquee"]);
    expect(nextPayment("Ceremony hire")).toBe("A$200 with no date");

    await deleteLine("Ceremony hire");

    expect(names()).toEqual(["Reception venue", "Marquee"]);
    await userEvent.click(
      within(toastOf("Ceremony hire")).getByRole("button", {
        name: "Undo deleting “Ceremony hire”",
      }),
    );

    await waitFor(() => expect(names()).toEqual(["Ceremony hire", "Reception venue", "Marquee"]));
    const back = row("Ceremony hire").closest("li")!;
    expect(back.classList.contains("row-return")).toBe(true);
    await waitFor(() => expect(back.classList.contains("row-return")).toBe(false));
    expect(nextPayment("Ceremony hire")).toBe("A$200 with no date");
    expect(await screen.findByText("Restored “Ceremony hire”")).toBeTruthy();
    await new Promise((done) => setTimeout(done, 300));
    expect(deletes()).toEqual([]);
  });

  it("takes a keyboard press of Delete to Undo, and Undo back to the line", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    row("Ceremony hire").focus();
    await userEvent.keyboard("{Enter}");
    deleteButton().focus();

    await userEvent.keyboard("{Enter}");

    expect(names()).toEqual(["Reception venue", "Marquee"]);
    const undo = within(toastOf("Ceremony hire")).getByRole("button", {
      name: "Undo deleting “Ceremony hire”",
    });
    await waitFor(() => expect(document.activeElement).toBe(undo));

    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(names()).toEqual(["Reception venue", "Ceremony hire", "Marquee"]));
    await waitFor(() => expect(document.activeElement).toBe(row("Ceremony hire")));
    expect(deletes()).toEqual([]);
  });

  it("sends the DELETE once its toast has gone, and a reload meanwhile does not bring it back", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    refuse.add("c");

    await deleteLine("Ceremony hire");
    await deleteLine("Marquee");
    expire("Marquee");
    expect(await screen.findByText("Couldn't delete that item.")).toBeTruthy();
    await waitFor(() => expect(names()).toEqual(["Reception venue", "Marquee"]));
    expect(deletes()).toEqual([`${ITEM_URL}c`]);
    expect(nextPayment("Reception venue")).toBe("A$200 with no date");

    expire("Ceremony hire");

    await waitFor(() => expect(deletes()).toEqual([`${ITEM_URL}c`, `${ITEM_URL}b`]));
    await new Promise((done) => setTimeout(done, 300));
    expect(names()).toEqual(["Reception venue", "Marquee"]);
  });

  it("sends the page-exit DELETE kept alive", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    await deleteLine("Ceremony hire");

    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));

    await waitFor(() => expect(deletes()).toEqual([`${ITEM_URL}b`]));
    expect((deleteCalls()[0]![1] as RequestInit).keepalive).toBe(true);
  });

  it("sends the organiser to sign in when the delete meets an expired session", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    expired.add("b");

    await deleteLine("Ceremony hire");
    expire("Ceremony hire");

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Couldn't delete that item.")).toBeNull();
  });

  it("says so in a toast when the server refuses after the screen has been left", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    refuse.add("b");

    await deleteLine("Ceremony hire");
    cleanup();
    toast.dismiss(toasts()[0]!.id);

    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toContain(
        "Couldn't delete “Ceremony hire”. It is back in the budget.",
      ),
    );
  });

  it("counts a line a co-host has already deleted as deleted", async () => {
    mount();
    await screen.findByText("Ceremony hire");
    gone.add("b");

    await deleteLine("Ceremony hire");
    toast.dismiss(toasts()[0]!.id);

    await waitFor(() => expect(deletes()).toHaveLength(1));
    await Promise.all(authFetch.mock.results.map(({ value }) => value));
    await new Promise(requestAnimationFrame);
    expect(screen.queryByText("Ceremony hire")).toBeNull();
    expect(screen.queryByText("Couldn't delete that item.")).toBeNull();
  });
});
