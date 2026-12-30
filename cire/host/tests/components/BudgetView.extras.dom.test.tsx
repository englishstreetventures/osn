import { resetToasts, toast, Toaster, toasts } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let server: ReturnType<typeof createVendorBudgetServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
    activeProfileId: () => "p_me",
  }),
}));

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  EXTRAS,
  lineRow,
  WEDDING,
} from "../test-support/vendor-budget-server";

const WAY_IN = "Costs couples often miss";
const HALL = lineRow({
  id: "bit_hall",
  name: "Hall hire",
  category: "venue",
  quotedMinor: 900_000,
});
const CORKAGE = lineRow({
  id: "bit_corkage",
  name: "Corkage",
  category: "venue",
  quotedMinor: null,
  sortOrder: 7,
  extraKey: "corkage",
});

beforeEach(() => {
  __resetBudgetCache();
  __resetVendorsCache();
  server = createVendorBudgetServer();
  server.state.items = [HALL];
  server.state.extras = EXTRAS;
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const mount = (canEdit = true) =>
  render(() => (
    <>
      <BudgetView weddingId={WEDDING} canEdit={canEdit} canManage={canEdit} vendorsOpen={false} />
      <Toaster />
    </>
  ));

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const openList = async () => {
  await press("Add item");
  await press(WAY_IN);
  return screen.findByRole("list", { name: "Venue costs" });
};
const costs = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((row) => row.querySelector("[data-extra-name]")!.textContent);
const costRow = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-extra-name]")]
    .find((el) => el.textContent === name)!
    .closest("li")!;
const items = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="budget-venue"] [data-pick]')].map(
    (el) => el.textContent,
  );
const letToastsGo = () => {
  for (const { id } of toasts()) toast.remove(id);
};

describe("the costs couples often miss", () => {
  it("offers nothing where the API sends no list, and nothing in an item's details", async () => {
    server.state.extras = undefined;
    mount();
    await press("Hall hire");
    expect(screen.getByLabelText("Quote")).toHaveValue(9000);
    expect(screen.queryByText("Ask about extras")).toBeNull();
    await press("Add item");
    expect(screen.getByRole("button", { name: "Add to budget" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: WAY_IN })).toBeNull();
  });

  it("offers a viewer no way in, on an empty budget either", async () => {
    server.state.items = [];
    mount(false);
    await screen.findByText("No budget items yet");
    expect(screen.queryByRole("button", { name: WAY_IN })).toBeNull();
  });

  it("leaves a cost to add, and says so, when the add is refused", async () => {
    mount();
    await openList();
    server.refuse("POST /budget/extras", 500);
    await press("Add Corkage to your budget");
    expect(
      await screen.findByText("Couldn't add “Corkage”. Try again in a moment."),
    ).toBeInTheDocument();
    expect(items()).toEqual(["Hall hire"]);
    expect(within(costRow("Corkage")).queryByText("Added")).toBeNull();
    await waitFor(() => expect(server.reads("/budget")).toBe(2));
    await press("Add Corkage to your budget");
    await waitFor(() => expect(items()).toEqual(["Hall hire", "Corkage"]));
    expect(await screen.findByText("Added “Corkage” to your budget.")).toBeInTheDocument();
    expect(screen.getByTestId("budget-sum-venue")).toHaveTextContent("A$9,000");
  });

  it("shows one item, as added, when a co-host has added the cost already", async () => {
    mount();
    await openList();
    server.state.items = [HALL, CORKAGE];
    await press("Add Corkage to your budget");
    expect(await within(costRow("Corkage")).findByText("Added")).toBeInTheDocument();
    expect(items()).toEqual(["Hall hire", "Corkage"]);
    expect(within(costRow("Corkage")).queryByRole("button")).toBeNull();
  });

  it("sends nothing for a dismissal taken back, and puts the cost where it was", async () => {
    mount();
    const list = await openList();
    const before = costs(list);
    await press("Dismiss Corkage");
    expect(costs(list)).toEqual(before.filter((name) => name !== "Corkage"));
    await press("Undo dismissing “Corkage”");
    expect(costs(list)).toEqual(before);
    letToastsGo();
    await Promise.resolve();
    expect(server.writes()).toEqual([]);
  });

  it("keeps a cost off the list once its dismissal has been sent", async () => {
    mount();
    await openList();
    await press("Dismiss Postage");
    letToastsGo();
    await waitFor(() => expect(server.state.dismissed).toContain("postage"));
    await screen.findByRole("button", { name: "Show 1 dismissed" });
    expect(screen.queryByRole("list", { name: "Stationery costs" })).toBeNull();
    expect(screen.queryByText("Stationery")).toBeNull();
  });

  it("puts a cost back, and says why, when its dismissal is refused", async () => {
    mount();
    const list = await openList();
    server.state.items = [HALL, CORKAGE];
    await press("Dismiss Corkage");
    letToastsGo();
    expect(
      await screen.findByText(
        "“Corkage” is already in the budget, so it stays here. Delete the item to take it off.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(costs(list)).toContain("Corkage"));
    expect(await within(costRow("Corkage")).findByText("Added")).toBeInTheDocument();

    server.refuse("POST /budget/extras/venue-overtime/dismiss", 500);
    await press("Dismiss Venue overtime");
    letToastsGo();
    expect(
      await screen.findByText("Couldn't dismiss “Venue overtime”. It is back in the list."),
    ).toBeInTheDocument();
    await waitFor(() => expect(costs(list)).toContain("Venue overtime"));
  });

  it("sees a deleted item's delete through before its cost is added again", async () => {
    server.state.items = [HALL, CORKAGE];
    mount();
    await press("Corkage");
    await press("Delete item");
    expect(items()).toEqual(["Hall hire"]);
    await openList();
    await press("Show 1 dismissed");
    await press("Add Corkage to your budget");
    await waitFor(() => expect(items()).toEqual(["Hall hire", "Corkage"]));
    expect(server.writes()).toEqual(["DELETE /budget/items/bit_corkage", "POST /budget/extras"]);
    expect(costs(screen.getByRole("list", { name: "Dismissed costs" }))).toEqual(["Corkage"]);
    await press("Hide dismissed");
    expect(costs(screen.getByRole("list", { name: "Venue costs" }))).toContain("Corkage");
    expect(server.state.items.map((item) => item.id)).not.toContain("bit_corkage");

    await press("Corkage");
    await press("Delete item");
    letToastsGo();
    await waitFor(() => expect(server.state.items).toEqual([HALL]));
    await openList();
    expect(screen.getByRole("button", { name: "Show 1 dismissed" })).toBeInTheDocument();
  });

  it("sums no service whose costs have no price yet", async () => {
    server.state.items = [CORKAGE, { ...CORKAGE, id: "bit_overtime", extraKey: "venue-overtime" }];
    mount();
    expect(await screen.findAllByText("no price yet")).toHaveLength(2);
    expect(screen.queryByTestId("budget-sum-venue")).toBeNull();
  });

  it("asks an item with a quote about its own service's costs, but not one dismissed", async () => {
    server.state.items = [
      HALL,
      { ...CORKAGE, quotedMinor: 50_000 },
      lineRow({ category: "venue", quotedMinor: null }),
    ];
    server.state.dismissed.add("weekend-holiday-surcharge");
    mount(false);
    await press("Hall hire");
    const asks = screen.getByRole("list", { name: "Ask about extras" });
    expect(
      within(asks)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "What does it cost if we stay past the end time?",
      "Do you charge corkage if we bring our own drinks?",
    ]);
    for (const other of ["Corkage", "Flowers"]) {
      await press(other);
      expect(screen.queryByRole("list", { name: "Ask about extras" })).toBeNull();
    }
  });
});
