import { resetToasts, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache, peekCachedTasks } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  taskRow,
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
  __resetTasksCache();
  __resetSettingsCache();
  server = createVendorBudgetServer();
  server.state.vendors = [vendorRow()];
  server.state.tasks = [
    taskRow(),
    taskRow({
      id: "tsk_2",
      title: "Book the remaining suppliers",
      templateItem: "book-other-suppliers",
    }),
    taskRow({ id: "tsk_v", title: "Visit and book your venues", templateItem: "book-venues" }),
  ];
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = () => render(() => <VendorsView weddingId={WEDDING} currency="AUD" canEdit />);
const setStatus = async (value: string) =>
  fireEvent.change(await screen.findByLabelText("Status for Bower & Bloom"), {
    target: { value },
  });
const offer = () => screen.queryByRole("group", { name: "Tasks this booking may finish" });
const boxes = () => within(offer()!).getAllByRole<HTMLInputElement>("checkbox");

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("booking a vendor", () => {
  it("offers the tasks of the category the vendor is moved to while the offer is open", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit Bower & Bloom" }));
    const form = await screen.findByRole("form", { name: "Edit Bower & Bloom" });
    fireEvent.change(within(form).getByLabelText(/^category/i), { target: { value: "venue" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(boxes().map((box) => box.labels?.[0]?.textContent)).toEqual([
        "Visit and book your venues",
      ]),
    );
  });

  it("offers the matching tasks unticked, and finishes only the one the couple tick", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    expect(boxes().map((box) => [box.labels?.[0]?.textContent, box.checked])).toEqual([
      ["Book the suppliers you most want", false],
      ["Book the remaining suppliers", false],
    ]);
    expect(server.writes()).toEqual(["PATCH /vendors/ven_1"]);

    fireEvent.click(boxes()[0]!);
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    expect(server.sent.at(-1)).toMatchObject({ path: "/tasks/tsk_1", body: { status: "done" } });
    await waitFor(() =>
      expect(peekCachedTasks(WEDDING)?.map((t) => [t.id, t.status, t.completedAt])).toEqual([
        ["tsk_1", "done", 5],
        ["tsk_2", "open", null],
        ["tsk_v", "open", null],
      ]),
    );
    await waitFor(() => expect(boxes().map((box) => box.checked)).toEqual([true, false]));

    fireEvent.click(within(offer()!).getByRole("button", { name: "Done" }));
    expect(offer()).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Status for Bower & Bloom")).toHaveFocus();
  });

  it("an untick opens the task again, with the date the server gives it", async () => {
    server.state.tasks = [taskRow({ dueAt: "2026-03-01" })];
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    fireEvent.click(boxes()[0]!);
    await waitFor(() => expect(boxes()[0]).toBeChecked());
    server.state.tasks[0]!.dueAt = "2026-05-01";
    fireEvent.click(boxes()[0]!);
    await waitFor(() =>
      expect(peekCachedTasks(WEDDING)).toMatchObject([
        { status: "open", completedAt: null, dueAt: "2026-05-01" },
      ]),
    );
    expect(server.sent.at(-1)).toMatchObject({ path: "/tasks/tsk_1", body: { status: "open" } });
    await waitFor(() => expect(boxes()[0]).not.toBeChecked());
  });

  it("an untick pressed before the tick is answered stays", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    const tick = server.hold("PATCH /tasks/tsk_1");
    const untick = server.hold("PATCH /tasks/tsk_1");
    fireEvent.click(boxes()[0]!);
    fireEvent.click(boxes()[0]!);
    tick();
    await waitFor(() => expect(server.writes()).toHaveLength(3));
    expect(peekCachedTasks(WEDDING)![0]).toMatchObject({ status: "open", completedAt: null });
    untick();
    await waitFor(() => expect(boxes()[0]).not.toBeChecked());
  });

  it("a booking that matches nothing leaves another vendor's offer open", async () => {
    server.state.vendors.push(
      vendorRow({ id: "ven_2", name: "The Hall", category: "venue", sortOrder: 1 }),
    );
    server.state.tasks = [taskRow()];
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Status for The Hall"), { target: { value: "booked" } });
    await waitFor(() => expect(server.writes()).toHaveLength(2));
    await settled();
    expect(offer()).toBeInTheDocument();
  });

  it("says nothing of the offer while its vendor is being deleted, and says it again on Undo", async () => {
    show();
    await setStatus("booked");
    const said = () =>
      screen.getAllByRole("status").filter((el) => el.textContent?.startsWith("Booked."));
    await waitFor(() => expect(said()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bower & Bloom" }));
    await waitFor(() => expect(said()).toHaveLength(0));
    toasts()
      .find((t) => t.action)!
      .action!.onClick();
    await waitFor(() => expect(said()).toHaveLength(1));
    expect(offer()).toBeInTheDocument();
  });

  it("Not now leaves every task open", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    fireEvent.click(within(offer()!).getByRole("button", { name: "Not now" }));
    expect(offer()).not.toBeInTheDocument();
    expect(server.writes()).toEqual(["PATCH /vendors/ven_1"]);
  });

  it("a refused tick says so and unticks the box", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    server.refuse("PATCH /tasks/tsk_1", 500);
    fireEvent.click(boxes()[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't update that task");
    expect(boxes()[0]).not.toBeChecked();
  });

  it("offers nothing when Booked was refused", async () => {
    show();
    server.refuse("PATCH /vendors/ven_1", 500);
    await setStatus("booked");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(offer()).not.toBeInTheDocument();
    expect(server.reads("/tasks")).toBe(0);
  });

  it("offers nothing for another status, nor when no open starter task matches", async () => {
    server.state.tasks = [
      taskRow({ status: "done" }),
      taskRow({ id: "typed", templateItem: null }),
      taskRow({ id: "tsk_v", templateItem: "book-venues" }),
    ];
    show();
    await setStatus("quoted");
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    expect(server.reads("/tasks")).toBe(0);
    await setStatus("booked");
    await waitFor(() => expect(peekCachedTasks(WEDDING)).toHaveLength(3));
    await settled();
    expect(offer()).not.toBeInTheDocument();
    expect(screen.queryByText(/^Booked\. Some/)).not.toBeInTheDocument();
    await setStatus("contacted");
    await waitFor(() => expect(server.writes()).toHaveLength(3));
    expect(offer()).not.toBeInTheDocument();
  });

  it("takes the offer away when the vendor is no longer booked", async () => {
    show();
    await setStatus("booked");
    await waitFor(() => expect(offer()).toBeInTheDocument());
    await setStatus("declined");
    await waitFor(() => expect(offer()).not.toBeInTheDocument());
  });

  it("offers them for a vendor added as Booked", async () => {
    server.state.vendors = [];
    show();
    fireEvent.input(await screen.findByLabelText("Vendor name"), { target: { value: "Fern" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "venue" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "booked" } });
    fireEvent.click(screen.getByRole("button", { name: "Add vendor" }));
    await waitFor(() => expect(offer()).toBeInTheDocument());
    expect(boxes().map((box) => box.labels?.[0]?.textContent)).toEqual([
      "Visit and book your venues",
    ]);
  });
});
