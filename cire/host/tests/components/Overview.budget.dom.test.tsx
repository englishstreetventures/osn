import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Overview from "../../src/components/Overview";
import {
  __resetBudgetCache,
  type BudgetSnapshot,
  setCachedBudget,
} from "../../src/lib/budget-store";
import { addDays, localDay } from "../../src/lib/days";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const authFetch = vi.fn(async (url: string) => {
  if (String(url).includes("/settings"))
    return json({
      wedding: {
        weddingMonth: null,
        guestCountEstimate: null,
        currency: "AUD",
        budgetTotalMinor: null,
      },
    });
  if (String(url).includes("/rsvps")) return json({ events: [] });
  if (String(url).includes("/events")) return json([{ id: "e1" }]);
  if (String(url).includes("/guests")) return json([]);
  if (String(url).includes("/tasks")) return json({ tasks: [], viewerHostId: null });
  if (String(url).includes("/budget"))
    return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
  return json({});
});
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const snap = (over: Partial<BudgetSnapshot>): BudgetSnapshot => ({
  items: [],
  payments: [],
  budgetTotalMinor: null,
  currency: "AUD",
  ...over,
});

beforeEach(() => {
  __resetBudgetCache();
  authFetch.mockClear();
});

afterEach(cleanup);

describe("Overview budget widget", () => {
  it("says a budget that could not be read was not, rather than that there is none", async () => {
    const answer = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string) =>
      String(url).includes("/budget") ? json({}, 500) : answer(url),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/couldn't load your budget/i)).toBeInTheDocument();
    expect(screen.queryByText(/no budget yet/i)).not.toBeInTheDocument();
    authFetch.mockImplementation(answer);
  });

  it("shows the over-budget tone + note when spend exceeds the cap", async () => {
    setCachedBudget("wed_1", {
      items: [
        {
          id: "b1",
          weddingId: "wed_1",
          category: "venue",
          name: "Venue",
          estimateMinor: null,
          quotedMinor: null,
          actualMinor: 5000000,
          notes: null,
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      payments: [],
      budgetTotalMinor: 4000000,
      currency: "AUD",
    });
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/over budget/i)).toBeInTheDocument();
  });

  it("shows live spend once the budget is cached", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        budgetTotalMinor: 4500000,
        items: [
          {
            id: "a",
            weddingId: "wed_1",
            category: "venue",
            name: "Venue",
            estimateMinor: null,
            quotedMinor: null,
            actualMinor: 1700000,
            notes: null,
            sortOrder: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/45,000/)).toBeInTheDocument();
  });

  it("reads the budget in the wedding's own minor unit", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        currency: "JPY",
        budgetTotalMinor: 450_000,
        items: [
          {
            id: "a",
            weddingId: "wed_1",
            category: "venue",
            name: "Venue",
            estimateMinor: null,
            quotedMinor: null,
            actualMinor: 170_000,
            notes: null,
            sortOrder: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/450,000/)).toBeInTheDocument();
    expect(screen.getByText(/170,000/)).toBeInTheDocument();
  });

  it("reads what is tracked before a total is set in the wedding's own minor unit", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        currency: "JPY",
        budgetTotalMinor: null,
        items: [
          {
            id: "a",
            weddingId: "wed_1",
            category: "venue",
            name: "Venue",
            estimateMinor: null,
            quotedMinor: null,
            actualMinor: 170_000,
            notes: null,
            sortOrder: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/170,000 tracked — set a total/)).toBeInTheDocument();
  });

  it.each([
    { form: "a day", raw: (day: string) => day },
    {
      form: "a timestamp",
      raw: (day: string) => epochMillisecondsToIso(isoToEpochMilliseconds(`${day}T12:00:00`)),
    },
  ])("dates the next payment due on $form as What's next dates it", async ({ raw }) => {
    const dueAt = raw(addDays(localDay(epochMilliseconds()), 20));
    setCachedBudget(
      "wed_1",
      snap({
        budgetTotalMinor: 4_500_000,
        payments: [
          {
            id: "p1",
            budgetItemId: "b1",
            label: "Balance",
            amountMinor: 250_000,
            dueAt,
            paidAt: null,
            createdAt: 1,
          },
        ],
      }),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);

    const agendaRow = (await screen.findByText("Balance")).closest("button")!;
    const agendaDate = agendaRow.querySelector("time")!.textContent!;
    const next = await screen.findByText(/Next: Balance/);
    expect(next.textContent).toBe(`Next: Balance · due ${agendaDate}`);
    expect(next.textContent).toMatch(/· due \d{1,2} [A-Z][a-z]{2,3}$/);
    expect(next.textContent).not.toMatch(/\d{4}-\d{2}/);
  });

  it("draws a payment due on a day its month does not have, counted on", async () => {
    setCachedBudget(
      "wed_1",
      snap({
        budgetTotalMinor: 4_500_000,
        payments: [
          {
            id: "p1",
            budgetItemId: "b1",
            label: "Balance",
            amountMinor: 250_000,
            dueAt: "2026-02-30",
            paidAt: null,
            createdAt: 1,
          },
        ],
      }),
    );
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    const next = await screen.findByText(/Next: Balance/);
    expect(next.textContent).toMatch(/· due 2 Mar$/);
    const agendaRow = screen.getByText("Balance").closest("button")!;
    expect(agendaRow.querySelector("time")!.textContent).toMatch(/^2 Mar$/);
  });
});
