import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import Overview from "../../src/components/Overview";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { addDays, localDay } from "../../src/lib/days";
import { setCachedEvents } from "../../src/lib/events-store";
import { setCachedGuests } from "../../src/lib/guests-store";
import { __resetTasksCache, setCachedTasks, type TaskRow } from "../../src/lib/tasks-store";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const authFetch = vi.fn(async (url: string) => {
  if (url.endsWith("/settings"))
    return json({ wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } });
  if (url.endsWith("/rsvps")) return json({ events: [] });
  if (url.endsWith("/tasks")) return json({ tasks: [], viewerHostId: null });
  if (url.endsWith("/events")) return json([]);
  if (url.endsWith("/guests")) return json([]);
  if (url.endsWith("/budget"))
    return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
  return json({}, 404);
});
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
  };
});
vi.mock("../../src/components/GettingStarted", () => ({
  default: (p: { weddingId: string }) => <div data-testid="getting-started">{p.weddingId}</div>,
}));

const task = (over: Partial<TaskRow>): TaskRow => ({
  id: "t",
  weddingId: "wed_1",
  title: "T",
  notes: null,
  timeframeBucket: "6m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

const inDays = (n: number) => addDays(localDay(epochMilliseconds()), n);

beforeEach(() => {
  __resetBudgetCache();
  __resetTasksCache();
  authFetch.mockClear();
  setCachedGuests("wed_1", [{ familyId: "fam_a", firstName: "Al" } as never]);
});

function seedOneOfEachKind() {
  setCachedEvents("wed_1", [
    {
      id: "e1",
      name: "Ceremony rehearsal",
      startAt: epochMillisecondsToIso(isoToEpochMilliseconds(`${inDays(12)}T12:00:00`)),
    } as never,
  ]);
  setCachedTasks("wed_1", [
    task({ id: "t1", title: "Confirm florist", status: "open", dueAt: inDays(9) }),
  ]);
  setCachedBudget("wed_1", {
    items: [],
    payments: [
      {
        id: "p1",
        budgetItemId: "b1",
        label: "Venue balance",
        amountMinor: 800000,
        dueAt: inDays(3),
        paidAt: null,
        createdAt: 1,
      },
    ],
    budgetTotalMinor: null,
    currency: "AUD",
  });
}

afterEach(cleanup);

const agenda = () => within(document.querySelector<HTMLElement>(".overview-agenda")!);

describe("Overview what's-next band", () => {
  it("renders merged agenda rows and navigates on click", async () => {
    seedOneOfEachKind();

    const onNavigate = vi.fn();
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={onNavigate} />);

    const payment = await screen.findByText("Venue balance");
    expect(screen.getByText("Confirm florist")).toBeInTheDocument();
    expect(agenda().getByText("Ceremony rehearsal")).toBeInTheDocument();

    fireEvent.click(payment.closest("button")!);
    expect(onNavigate).toHaveBeenCalledWith("budget");
  });

  it("sends each agenda kind to its module and marks it with that module's icon", async () => {
    seedOneOfEachKind();
    const onNavigate = vi.fn();
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={onNavigate} />);

    const rows = [
      ["Venue balance", "budget", "lucide-piggy-bank"],
      ["Ceremony rehearsal", "events", "lucide-calendar-days"],
      ["Confirm florist", "checklist", "lucide-list-checks"],
    ] as const;
    await screen.findByText("Venue balance");
    for (const [label, module, iconClass] of rows) {
      const row = agenda().getByText(label).closest("button")!;
      expect(row.querySelector("svg")!.classList.contains(iconClass)).toBe(true);
      fireEvent.click(row);
      expect(onNavigate).toHaveBeenLastCalledWith(module);
    }
  });

  it("shows the empty-state line when there is nothing scheduled", async () => {
    setCachedEvents("wed_1", [{ id: "e1", name: "Ceremony" } as never]);
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
    expect(await screen.findByText(/nothing scheduled yet/i)).toBeInTheDocument();
  });
});

describe("the Overview's countdown at midnight", () => {
  it("moves to the next event when the day turns, with no new read", async () => {
    vi.useFakeTimers({
      now: isoToEpochMilliseconds("2026-10-14T23:59:00"),
      toFake: ["Date", "Temporal", "setTimeout", "clearTimeout"],
      shouldAdvanceTime: true,
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    setCachedEvents("wed_1", [
      {
        id: "e1",
        name: "Mehndi",
        startAt: epochMillisecondsToIso(isoToEpochMilliseconds("2026-10-14T15:00:00")),
      } as never,
      {
        id: "e2",
        name: "Ceremony",
        startAt: epochMillisecondsToIso(isoToEpochMilliseconds("2026-10-19T15:00:00")),
      } as never,
    ]);
    render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={vi.fn()} />);
    const countdown = (await screen.findByText("Today!")).parentElement!;
    expect(countdown.textContent).toBe("CountdownToday!Mehndi");
    vi.advanceTimersByTime(66_000);
    flush();
    expect(countdown.textContent).toBe("Countdown4days to goCeremony");
    expect(authFetch.mock.calls.filter(([url]) => url.endsWith("/events"))).toHaveLength(0);
  });
});
