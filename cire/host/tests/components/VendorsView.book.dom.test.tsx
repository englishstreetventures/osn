import { resetToasts, toast, Toaster, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BudgetView from "../../src/components/BudgetView";
import VendorsView from "../../src/components/VendorsView";
import { __resetBookings } from "../../src/lib/booking";
import { __resetBudgetCache, budgetAccessor } from "../../src/lib/budget-store";
import { formatMinor } from "../../src/lib/money";
import {
  __resetTasksCache,
  ensureTasks,
  fetchTasks,
  peekCachedTasks,
  rereadTasks,
} from "../../src/lib/tasks-store";
import { statusWord } from "../../src/lib/vendor-words";
import {
  __resetVendorsCache,
  peekCachedVendors,
  setCachedVendors,
} from "../../src/lib/vendors-store";
import {
  createVendorBudgetServer,
  lineRow,
  paymentRow,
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

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => redirectToLogin(),
}));

const LUNA = vendorRow({ name: "Luna Photo", category: "photography", status: "quoted" });
const HALL = vendorRow({
  id: "ven_hall",
  name: "Rosewood Hall",
  category: "venue",
  status: "contacted",
  quotedMinor: 900_000,
});
const PHOTOGRAPHER = lineRow({ name: "Photographer", category: "photography", quotedMinor: null });
const VENUE_TASK = taskRow({
  id: "tsk_venue",
  title: "Visit and book your venues",
  templateItem: "book-venues",
});
const BOOK = "POST /vendors/ven_1/book";
const UNBOOK = "POST /vendors/ven_1/unbook";

const aud = (minor: number) => formatMinor(minor, "AUD", { wholeUnits: "exact" });

beforeEach(() => {
  __resetBookings();
  __resetBudgetCache();
  __resetVendorsCache();
  __resetTasksCache();
  redirectToLogin.mockReset();
  server = createVendorBudgetServer();
  server.state.vendors = [structuredClone(LUNA)];
  server.state.tasks = [structuredClone(VENUE_TASK), taskRow()];
});

afterEach(() => {
  resetToasts();
  cleanup();
});

const show = async (canEdit = true, currency: string | null = "AUD") => {
  await ensureTasks(WEDDING, server.authFetch);
  const view = render(() => (
    <>
      <VendorsView weddingId={WEDDING} currency={currency} canEdit={canEdit} />
      <Toaster />
    </>
  ));
  await screen.findByTestId("vendors-open");
  return view;
};
const POINTER = { detail: 1 };
const KEYBOARD = { detail: 0 };
const pressBook = async (name = "Luna Photo", click = POINTER) => {
  const button = await screen.findByRole("button", { name: `Book ${name}` });
  button.focus();
  fireEvent.click(button, click);
};
const nameOf = (vendor = "Luna Photo") => screen.getByRole("button", { name: vendor });
const placeOf = (vendor?: string) =>
  nameOf(vendor).closest<HTMLElement>("[data-testid^='vendors-']")?.dataset.testid;
const statusOf = (vendor = "Luna Photo") =>
  screen.getByLabelText<HTMLSelectElement>(`Status for ${vendor}`);
const openStatus = async (vendor = "Luna Photo") => {
  fireEvent.click(await screen.findByRole("button", { name: vendor }), POINTER);
  return statusOf(vendor);
};
const choose = (select: HTMLSelectElement, value: string) =>
  fireEvent.change(select, { target: { value } });
const said = () => toasts().map((t) => t.message);
const expectSaid = (words: string) => waitFor(() => expect(said()).toEqual([words]));
const undoOf = (name = "Luna Photo") =>
  toasts().find((t) => t.action?.ariaLabel === `Undo booking ${name}`)?.action;
const lines = () =>
  (budgetAccessor(WEDDING)()?.items ?? []).map((line) => [
    line.name,
    line.vendorId,
    line.quotedMinor,
  ]);
const doneTasks = () =>
  (peekCachedTasks(WEDDING) ?? []).filter((t) => t.status === "done").map((t) => t.id);
const cachedStatus = (id = "ven_1") => peekCachedVendors(WEDDING)?.find((v) => v.id === id)?.status;
const readsOfAll = () => ["/vendors", "/budget", "/tasks"].map((path) => server.reads(path));
const NOTHING_CHANGED = "Nothing changed in your vendors, budget or checklist.";

describe("booking a vendor", () => {
  it("sends the quote it shows, once for two presses, and says so while it is out", async () => {
    const release = server.hold(BOOK);
    await show();
    await pressBook();
    const out = await screen.findByRole("button", { name: "Booking… Luna Photo" });
    fireEvent.click(out, POINTER);
    expect(server.writes()).toEqual([BOOK]);
    expect(server.sent.at(-1)!.body).toEqual({ quotedMinor: 480_000 });
    expect(await openStatus()).toHaveValue("booked");
    release();
    await expectSaid(`Booked Luna Photo. Added to your budget at ${aud(480_000)}.`);
    fireEvent.click(nameOf(), POINTER);
    expect(placeOf()).toBe("vendors-booked");
    expect(server.writes()).toEqual([BOOK]);
  });

  it("adds them to the budget at their quote", async () => {
    await show();
    await pressBook();
    await expectSaid(`Booked Luna Photo. Added to your budget at ${aud(480_000)}.`);
    expect(lines()).toEqual([["Luna Photo", "ven_1", 480_000]]);
    expect(doneTasks()).toEqual([]);
  });

  it("names both changes for a venue, whose task it ticks", async () => {
    server.state.vendors = [structuredClone(HALL)];
    await show();
    await pressBook("Rosewood Hall");
    await expectSaid(
      `Booked Rosewood Hall. Added to your budget at ${aud(900_000)}, and ticked “Visit and book your venues”.`,
    );
    expect(lines()).toEqual([["Rosewood Hall", "ven_hall", 900_000]]);
    expect(doneTasks()).toEqual(["tsk_venue"]);
  });

  it("names the item it took for them", async () => {
    server.state.items = [structuredClone(PHOTOGRAPHER)];
    await show();
    await pressBook();
    await expectSaid(
      `Booked Luna Photo. “Photographer” in your budget is now theirs, at ${aud(480_000)}.`,
    );
    expect(lines()).toEqual([["Photographer", "ven_1", 480_000]]);
  });

  it("names their own item when its quote changes", async () => {
    server.state.items = [{ ...PHOTOGRAPHER, vendorId: "ven_1", quotedMinor: 100 }];
    await show();
    await pressBook();
    await expectSaid(`Booked Luna Photo. “Photographer” in your budget is now ${aud(480_000)}.`);
    expect(lines()).toEqual([["Photographer", "ven_1", 480_000]]);
  });

  it("says no more than Booked when the budget has them at that quote", async () => {
    server.state.items = [{ ...PHOTOGRAPHER, vendorId: "ven_1", quotedMinor: 480_000 }];
    await show();
    await pressBook();
    await expectSaid("Booked Luna Photo.");
    expect(lines()).toEqual([["Photographer", "ven_1", 480_000]]);
  });

  it("says why nothing was added for a vendor with no quote, booked by their status", async () => {
    server.state.vendors = [{ ...LUNA, quotedMinor: null }];
    await show();
    expect(screen.queryByRole("button", { name: "Book Luna Photo" })).not.toBeInTheDocument();
    choose(await openStatus(), "booked");
    await expectSaid(
      "Booked Luna Photo. They have no quote yet, so nothing was added to your budget.",
    );
    expect(server.writes()).toEqual([BOOK]);
    expect(server.sent.find((s) => s.method === "POST")!.body).toEqual({ quotedMinor: null });
  });

  it("says why nothing was added for a venue with no quote, and still ticks its task", async () => {
    server.state.vendors = [{ ...HALL, quotedMinor: null }];
    await show();
    choose(await openStatus("Rosewood Hall"), "booked");
    await expectSaid(
      "Booked Rosewood Hall. They have no quote yet, so nothing was added to your budget. Ticked “Visit and book your venues”.",
    );
    expect([lines(), doneTasks()]).toEqual([[], ["tsk_venue"]]);
  });

  it("names the task alone for a venue the budget has at that quote", async () => {
    server.state.vendors = [structuredClone(HALL)];
    server.state.items = [
      lineRow({ category: "venue", vendorId: "ven_hall", quotedMinor: 900_000 }),
    ];
    await show();
    await pressBook("Rosewood Hall");
    await expectSaid("Booked Rosewood Hall. Ticked “Visit and book your venues”.");
    expect(doneTasks()).toEqual(["tsk_venue"]);
  });

  it("names no amount before the currency is read, when only a status can book", async () => {
    await show(true, null);
    expect(screen.queryByRole("button", { name: /^Book/ })).not.toBeInTheDocument();
    choose(await openStatus(), "booked");
    await expectSaid("Booked Luna Photo. Added to your budget.");
  });

  it("shows them booked when an earlier status is still out", async () => {
    await show();
    const release = server.hold("PATCH /vendors/ven_1");
    choose(await openStatus(), "contacted");
    expect(statusOf()).toHaveValue("contacted");
    await pressBook();
    expect(statusOf()).toHaveValue("booked");
    release();
    await waitFor(() => expect(cachedStatus()).toBe("booked"));
    expect(server.writes()).toEqual(["PATCH /vendors/ven_1", BOOK]);
  });

  it("keeps its tick when a read of the checklist sent before it answers after", async () => {
    server.state.vendors = [structuredClone(HALL)];
    await show();
    const release = server.hold("GET /tasks");
    const read = rereadTasks(WEDDING, () => fetchTasks(WEDDING, server.authFetch));
    await pressBook("Rosewood Hall");
    await waitFor(() => expect(undoOf("Rosewood Hall")).toBeDefined());
    release();
    await read;
    expect(doneTasks()).toEqual(["tsk_venue"]);
  });

  it("changes no other item, payment or task, and nor does its Undo", async () => {
    server.state.vendors = [structuredClone(HALL)];
    server.state.tasks.reverse();
    server.state.items = [lineRow({ id: "bit_flowers" })];
    server.state.payments = [paymentRow({ budgetItemId: "bit_flowers" })];
    await show();
    const others = () => [
      budgetAccessor(WEDDING)()?.items.filter(({ id }) => id === "bit_flowers"),
      budgetAccessor(WEDDING)()?.payments,
      peekCachedTasks(WEDDING)?.filter(({ id }) => id !== "tsk_venue"),
    ];
    const before = structuredClone(others());
    await pressBook("Rosewood Hall");
    await waitFor(() => expect(undoOf("Rosewood Hall")).toBeDefined());
    expect([lines().length, doneTasks()]).toEqual([2, ["tsk_venue"]]);
    expect(others()).toEqual(before);
    undoOf("Rosewood Hall")!.onClick();
    await waitFor(() => expect(cachedStatus("ven_hall")).toBe("contacted"));
    expect([lines().length, doneTasks()]).toEqual([1, []]);
    expect(others()).toEqual(before);
  });

  it("stays out until its own answer comes, whatever another booking's says", async () => {
    server.state.vendors.push(structuredClone(HALL));
    const release = server.hold(BOOK);
    await show();
    await pressBook();
    await pressBook("Rosewood Hall");
    await waitFor(() => expect(cachedStatus("ven_hall")).toBe("booked"));
    expect(screen.getByRole("button", { name: "Booking… Luna Photo" })).toBeInTheDocument();
    release();
    await waitFor(() => expect(cachedStatus()).toBe("booked"));
  });

  it("names the item it took for a vendor with no quote, and no price", async () => {
    server.state.vendors = [{ ...LUNA, quotedMinor: null }];
    server.state.items = [structuredClone(PHOTOGRAPHER)];
    await show();
    choose(await openStatus(), "booked");
    await expectSaid("Booked Luna Photo. “Photographer” in your budget is now theirs.");
    expect(lines()).toEqual([["Photographer", "ven_1", null]]);
  });

  it("hands focus to the vendor's name in its new place after a pointer", async () => {
    await show();
    await pressBook();
    await waitFor(() => expect(placeOf()).toBe("vendors-booked"));
    await waitFor(() => expect(nameOf()).toHaveFocus());
  });

  it("hands focus to Undo after a keyboard press, and Undo hands it to the name", async () => {
    await show();
    await pressBook("Luna Photo", KEYBOARD);
    const undo = await screen.findByRole("button", { name: "Undo booking Luna Photo" });
    await waitFor(() => expect(undo).toHaveFocus());
    fireEvent.click(undo, KEYBOARD);
    await waitFor(() => expect(placeOf()).toBe("vendors-open"));
    await waitFor(() => expect(nameOf()).toHaveFocus());
  });

  it("leaves focus where the couple has taken it since", async () => {
    const release = server.hold(BOOK);
    server.state.vendors.push(structuredClone(HALL));
    await show();
    await pressBook("Luna Photo", KEYBOARD);
    await screen.findByRole("button", { name: "Booking… Luna Photo" });
    nameOf("Rosewood Hall").focus();
    release();
    await waitFor(() => expect(placeOf()).toBe("vendors-booked"));
    expect(nameOf("Rosewood Hall")).toHaveFocus();
  });

  it("sees a delete of the item it would take through first", async () => {
    server.state.items = [structuredClone(PHOTOGRAPHER)];
    const budget = render(() => (
      <BudgetView weddingId={WEDDING} canEdit canManage vendorsOpen={true} />
    ));
    fireEvent.click(await screen.findByRole("button", { name: "Photographer" }), POINTER);
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }), POINTER);
    budget.unmount();
    await show();
    await pressBook();
    await waitFor(() => expect(lines()).toEqual([["Luna Photo", "ven_1", 480_000]]));
    expect(server.writes()).toEqual(["DELETE /budget/items/bit_1", BOOK]);
  });

  it("sees a delete of another vendor of the service through first, and takes their item", async () => {
    server.state.vendors.push(vendorRow({ id: "ven_2", name: "Sol", category: "photography" }));
    server.state.items = [{ ...PHOTOGRAPHER, vendorId: "ven_2" }];
    await show();
    await openStatus("Sol");
    fireEvent.click(screen.getByRole("button", { name: "Delete Sol" }), POINTER);
    await pressBook();
    await waitFor(() => expect(lines()).toEqual([["Photographer", "ven_1", 480_000]]));
    expect(server.writes()).toEqual(["DELETE /vendors/ven_2", BOOK]);
  });

  it("books by the status as by the button", async () => {
    await show();
    choose(await openStatus(), "booked");
    await expectSaid(`Booked Luna Photo. Added to your budget at ${aud(480_000)}.`);
    expect(server.writes()).toEqual([BOOK]);
    expect(undoOf()).toBeDefined();
  });

  it("sends a status chosen while it is out after it, which wins and has no Undo", async () => {
    const release = server.hold(BOOK);
    await show();
    await pressBook();
    choose(await openStatus(), "contacted");
    expect(server.writes()).toEqual([BOOK]);
    release();
    await waitFor(() => expect(server.writes()).toEqual([BOOK, "PATCH /vendors/ven_1"]));
    await waitFor(() => expect(cachedStatus()).toBe("contacted"));
    expect(server.sent.at(-1)!.body).toEqual({ status: "contacted" });
    expect(statusOf()).toHaveValue("contacted");
    expect(undoOf()).toBeUndefined();
  });

  it("leaves the budget and the checklist alone when Booked is taken off by the status", async () => {
    server.state.vendors = [{ ...HALL, status: "booked" }, structuredClone(LUNA)];
    server.state.items = [lineRow({ category: "venue", vendorId: "ven_hall" })];
    server.state.tasks[0] = { ...VENUE_TASK, status: "done", completedAt: 5 };
    await show();
    choose(await openStatus("Rosewood Hall"), "declined");
    await waitFor(() => expect(server.writes()).toEqual(["PATCH /vendors/ven_hall"]));
    expect(server.sent.at(-1)!.body).toEqual({ status: "declined" });
    expect(lines()).toEqual([["Flowers", "ven_hall", 480_000]]);
    expect(doneTasks()).toEqual(["tsk_venue"]);
  });
});

describe("a booking that did not go as asked", () => {
  it("says a co-host has booked them already, with nothing to undo", async () => {
    await show();
    server.state.vendors[0]!.status = "booked";
    await pressBook();
    await expectSaid("Luna Photo is already booked.");
    expect(undoOf()).toBeUndefined();
    expect(placeOf()).toBe("vendors-booked");
  });

  it("shows what the co-host's booking did to the budget and the checklist", async () => {
    server.state.vendors = [structuredClone(HALL)];
    await show();
    server.state.vendors[0]!.status = "booked";
    server.state.items = [lineRow({ category: "venue", vendorId: "ven_hall", name: "Hall" })];
    Object.assign(server.state.tasks[0]!, { status: "done", completedAt: 5 });
    await pressBook("Rosewood Hall");
    await expectSaid("Rosewood Hall is already booked.");
    await waitFor(() => expect(lines()).toEqual([["Hall", "ven_hall", 480_000]]));
    await waitFor(() => expect(doneTasks()).toEqual(["tsk_venue"]));
  });

  it("says their quote has moved, shows it, and books at it on the next press", async () => {
    await show();
    server.state.vendors[0]!.quotedMinor = 650_000;
    await pressBook();
    await expectSaid(
      `Luna Photo's quote is now ${aud(650_000)}, so nothing was booked. Check it, then press Book again.`,
    );
    expect(placeOf()).toBe("vendors-open");
    expect(screen.getByTestId("vendors-open")).toHaveTextContent(aud(650_000));
    resetToasts();
    await pressBook();
    await expectSaid(`Booked Luna Photo. Added to your budget at ${aud(650_000)}.`);
  });

  it("names no new quote when theirs has been taken away", async () => {
    server.state.vendors.unshift(structuredClone(HALL));
    await show();
    server.state.vendors[1]!.quotedMinor = null;
    await pressBook();
    await expectSaid(
      "Luna Photo or your budget has just changed, so nothing was booked. Check them, then press Book again.",
    );
    expect(screen.getByRole("button", { name: "Add quote from Luna Photo" })).toBeInTheDocument();
  });

  it("says something else has moved when their quote has not", async () => {
    server.refuse(BOOK, 409, { error: "booking_changed" });
    await show();
    await pressBook();
    await expectSaid(
      "Luna Photo or your budget has just changed, so nothing was booked. Check them, then press Book again.",
    );
    expect(placeOf()).toBe("vendors-open");
  });

  it.each([400, 402, 403, 404, 429])(
    "says a %i changed nothing, and keeps them",
    async (status) => {
      server.refuse(BOOK, status, { error: "no" });
      await show();
      const before = readsOfAll();
      await pressBook();
      await expectSaid(`Couldn't book Luna Photo. ${NOTHING_CHANGED}`);
      await waitFor(() => expect(readsOfAll()).toEqual(before.map((n) => n + 1)));
      await waitFor(() => expect(placeOf()).toBe("vendors-open"));
      expect(await openStatus()).toHaveValue("quoted");
    },
  );

  it("says they are gone when a co-host has deleted them", async () => {
    server.state.vendors.push(structuredClone(HALL));
    await show();
    server.state.vendors.shift();
    await pressBook();
    await expectSaid("Luna Photo is no longer in My vendors.");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Luna Photo" })).not.toBeInTheDocument(),
    );
  });

  it("cannot tell after a 500, and reads all three again", async () => {
    server.refuse(BOOK, 500);
    await show();
    const before = readsOfAll();
    await pressBook();
    await expectSaid(
      "We can't tell if Luna Photo was booked. Check here, your budget and your checklist.",
    );
    await waitFor(() => expect(readsOfAll()).toEqual(before.map((n) => n + 1)));
  });

  it("cannot tell when no answer comes, and shows what the server then has", async () => {
    server.drop(BOOK);
    await show();
    await pressBook();
    await expectSaid(
      "We can't tell if Luna Photo was booked. Check here, your budget and your checklist.",
    );
    await waitFor(() => expect(placeOf()).toBe("vendors-booked"));
    await waitFor(() => expect(lines()).toEqual([["Luna Photo", "ven_1", 480_000]]));
    expect(undoOf()).toBeUndefined();
  });

  it("goes to sign-in when the session is over, and says nothing", async () => {
    server.refuse(BOOK, 401);
    await show();
    await pressBook();
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledOnce());
    expect(said()).toEqual([]);
  });
});

describe("taking a booking back", () => {
  const booked = async (name = "Luna Photo") => {
    await show();
    await pressBook(name);
    await waitFor(() => expect(undoOf(name)).toBeDefined());
    return undoOf(name)!;
  };

  it("puts back the status, the budget and the task in one request", async () => {
    server.state.vendors = [structuredClone(HALL)];
    const undo = await booked("Rosewood Hall");
    undo.onClick();
    await waitFor(() => expect(said()).toContain("Rosewood Hall is no longer booked."));
    expect([cachedStatus("ven_hall"), lines(), doneTasks()]).toEqual(["contacted", [], []]);
    expect(server.writes()).toEqual([
      "POST /vendors/ven_hall/book",
      "POST /vendors/ven_hall/unbook",
    ]);
  });

  it("puts back the item it took, with the quote it had", async () => {
    server.state.items = [{ ...PHOTOGRAPHER, quotedMinor: 100 }];
    (await booked()).onClick();
    await waitFor(() => expect(lines()).toEqual([["Photographer", null, 100]]));
  });

  it("lets them be booked again", async () => {
    (await booked()).onClick();
    await waitFor(() => expect(cachedStatus()).toBe("quoted"));
    await pressBook();
    await waitFor(() => expect(cachedStatus()).toBe("booked"));
    expect(server.writes()).toEqual([BOOK, UNBOOK, BOOK]);
  });

  it("is sent once, however often it is pressed", async () => {
    const undo = await booked();
    undo.onClick();
    undo.onClick();
    await waitFor(() => expect(cachedStatus()).toBe("quoted"));
    expect(server.writes()).toEqual([BOOK, UNBOOK]);
  });

  it("works after the page has been left, for every view that shows them", async () => {
    const undo = await booked();
    cleanup();
    undo.onClick();
    await waitFor(() => expect(cachedStatus()).toBe("quoted"));
    expect(lines()).toEqual([]);
    expect(said()).toContain("Luna Photo is no longer booked.");
  });

  it("says which parts stay because they have changed", async () => {
    server.state.vendors = [structuredClone(HALL)];
    const undo = await booked("Rosewood Hall");
    server.state.payments = [paymentRow({ budgetItemId: server.state.items[0]!.id })];
    server.state.tasks[0]!.completedAt = 7;
    undo.onClick();
    await waitFor(() =>
      expect(said()).toContain(
        "Rosewood Hall is no longer booked. Their budget item stays, since it has changed. The task stays ticked, since it has changed.",
      ),
    );
    expect(cachedStatus("ven_hall")).toBe("contacted");
    expect(lines()).toEqual([["Rosewood Hall", "ven_hall", 900_000]]);
    expect(doneTasks()).toEqual(["tsk_venue"]);
    await waitFor(() => expect(budgetAccessor(WEDDING)()?.payments).toHaveLength(1));
    await waitFor(() => expect(peekCachedTasks(WEDDING)?.[0]?.completedAt).toBe(7));
  });

  it("names the other booked venue the task stays ticked for", async () => {
    server.state.vendors = [
      structuredClone(HALL),
      vendorRow({ id: "ven_garden", name: "Fern Garden", category: "venue", status: "quoted" }),
    ];
    const undo = await booked("Rosewood Hall");
    fireEvent.click(screen.getByRole("button", { name: /^Others/ }), POINTER);
    choose(await openStatus("Fern Garden"), "booked");
    await waitFor(() => expect(server.state.vendors[1]!.status).toBe("booked"));
    undo.onClick();
    await waitFor(() =>
      expect(said()).toContain(
        "Rosewood Hall is no longer booked. The task stays ticked, since Fern Garden is booked.",
      ),
    );
    expect(doneTasks()).toEqual(["tsk_venue"]);
  });

  it("shows no item that a co-host has deleted since", async () => {
    const undo = await booked();
    server.state.items = [];
    undo.onClick();
    await waitFor(() => expect(cachedStatus()).toBe("quoted"));
    await waitFor(() => expect(lines()).toEqual([]));
  });

  it("says nothing was undone when the vendor has changed since", async () => {
    const undo = await booked();
    server.state.vendors[0]!.updatedAt += 1000;
    undo.onClick();
    await waitFor(() =>
      expect(said()).toContain("Luna Photo has changed since, so nothing was undone."),
    );
    expect(placeOf()).toBe("vendors-booked");
  });

  it("says they are gone when a co-host has deleted them", async () => {
    const undo = await booked();
    server.state.vendors = [];
    undo.onClick();
    await waitFor(() => expect(said()).toContain("Luna Photo is no longer in My vendors."));
    await waitFor(() => expect(screen.queryByText("Luna Photo")).not.toBeInTheDocument());
  });

  it("leaves focus where the couple has taken it", async () => {
    const undo = await booked();
    const elsewhere = screen.getByRole("button", { name: "Add vendor" });
    elsewhere.focus();
    undo.onClick();
    await waitFor(() => expect(cachedStatus()).toBe("quoted"));
    expect(elsewhere).toHaveFocus();
  });

  it.each([403, 404, 429])("says a %i left them booked", async (status) => {
    const undo = await booked();
    server.refuse(UNBOOK, status);
    undo.onClick();
    await waitFor(() =>
      expect(said()).toContain(
        "Couldn't undo that. Luna Photo is still booked, with your budget and checklist as they were.",
      ),
    );
    expect(placeOf()).toBe("vendors-booked");
  });

  it.each(["500", "no answer"])("cannot tell after %s, and reads all three again", async (how) => {
    const undo = await booked();
    const before = readsOfAll();
    if (how === "500") server.refuse(UNBOOK, 500);
    else server.drop(UNBOOK);
    undo.onClick();
    await waitFor(() =>
      expect(said()).toContain(
        "We can't tell if that was undone. Check here, your budget and your checklist.",
      ),
    );
    await waitFor(() => expect(readsOfAll()).toEqual(before.map((n) => n + 1)));
  });

  it("goes to sign-in when the session is over", async () => {
    const undo = await booked();
    server.refuse(UNBOOK, 401);
    undo.onClick();
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledOnce());
  });

  it("goes before a status chosen while it is out", async () => {
    const undo = await booked();
    const release = server.hold(UNBOOK);
    undo.onClick();
    choose(await openStatus(), "declined");
    const change = "PATCH /vendors/ven_1";
    const sentEarly = waitFor(() => expect(server.writes()).toContain(change), { timeout: 100 });
    await expect(sentEarly).rejects.toThrow(change);
    release();
    await waitFor(() => expect(server.writes()).toEqual([BOOK, UNBOOK, change]));
    await waitFor(() => expect(cachedStatus()).toBe("declined"));
    expect(server.state.vendors[0]!.status).toBe("declined");
  });

  it("is no longer offered once they are listed in the directory", async () => {
    await booked();
    await openStatus();
    fireEvent.click(screen.getByRole("button", { name: "List in directory: Luna Photo" }));
    const address = screen.getByLabelText<HTMLInputElement>(/vendor email/i);
    fireEvent.input(address, { target: { value: "hello@luna.example" } });
    expect(undoOf()).toBeDefined();
    server.refuse("POST /vendors/ven_1/list-in-directory", 500);
    fireEvent.submit(address.closest("form")!);
    await waitFor(() => expect(undoOf()).toBeUndefined());
  });

  it("is no longer offered once this page writes to the vendor again", async () => {
    await booked();
    choose(await openStatus(), "declined");
    await waitFor(() => expect(undoOf()).toBeUndefined());
    await waitFor(() => expect(cachedStatus()).toBe("declined"));
  });

  it("is no longer offered once the vendor is deleted", async () => {
    await booked();
    await openStatus();
    fireEvent.click(screen.getByRole("button", { name: "Delete Luna Photo" }), POINTER);
    await waitFor(() => expect(undoOf()).toBeUndefined());
    for (const { id } of toasts()) toast.dismiss(id);
    await waitFor(() => expect(server.writes()).toEqual([BOOK, "DELETE /vendors/ven_1"]));
  });
});

describe("a booking and a change to the same budget item", () => {
  const UNLINK = "PUT /budget/items/bit_1/vendor";
  const stored = () =>
    server.state.items.map((line) => [line.name, line.vendorId, line.quotedMinor]);
  const unlink = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Budget for Luna Photo" }), POINTER);
    fireEvent.click(
      await screen.findByRole("button", { name: "Unlink Photographer from Luna Photo" }),
      POINTER,
    );
  };
  const showOpen = async () => {
    await show();
    fireEvent.click(nameOf(), POINTER);
  };
  const whatIsNotHeldLands = () => new Promise((resolve) => setTimeout(resolve, 20));

  beforeEach(() => {
    server.state.items = [{ ...PHOTOGRAPHER, vendorId: "ven_1", quotedMinor: 100 }];
  });

  it("shows what a co-host put in the budget before the press", async () => {
    server.state.items = [];
    await show();
    server.state.items = [
      lineRow({ id: "bit_theirs", category: "photography", vendorId: "ven_1", name: "Photos" }),
    ];
    await pressBook();
    await waitFor(() => expect(lines()).toEqual([["Photos", "ven_1", 480_000]]));
  });

  it("reads a co-host's item for what the booking does not answer about it", async () => {
    server.state.items = [];
    await show();
    const headcount = { expected: 80, confirmed: 60 };
    server.state.items = [
      lineRow({
        category: "photography",
        vendorId: "ven_1",
        quotedMinor: 100,
        unitPriceMinor: 5_000,
        headcount,
      }),
    ];
    await pressBook();
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(budgetAccessor(WEDDING)()!.items[0]).toMatchObject({ unitPriceMinor: 5_000, headcount });
  });

  it("shows the quote a co-host gave their item before the press", async () => {
    server.state.items.unshift(lineRow({ id: "bit_other", vendorId: "ven_other" }));
    await show();
    server.state.items[1]!.quotedMinor = 480_000;
    await pressBook();
    await expectSaid("Booked Luna Photo.");
    await waitFor(() => expect(lines()[1]).toEqual(["Photographer", "ven_1", 480_000]));
  });

  it("waits for a change to their item in another service", async () => {
    server.state.items[0]!.category = "other";
    const release = server.hold(UNLINK);
    await showOpen();
    await unlink();
    await pressBook();
    await whatIsNotHeldLands();
    expect(server.writes()).toEqual([UNLINK]);
    release();
    await waitFor(() => expect(server.writes()).toEqual([UNLINK, BOOK]));
  });

  it("does not wait for a change to an item it cannot touch", async () => {
    server.state.vendors.push(vendorRow({ id: "ven_2", quotedMinor: null }));
    server.state.items.push(lineRow({ id: "bit_2", vendorId: "ven_2" }));
    const release = server.hold("PUT /budget/items/bit_2/vendor");
    await show();
    fireEvent.click(nameOf("Bower & Bloom"), POINTER);
    fireEvent.click(screen.getByRole("button", { name: "Budget for Bower & Bloom" }), POINTER);
    fireEvent.click(
      await screen.findByRole("button", { name: "Unlink Flowers from Bower & Bloom" }),
      POINTER,
    );
    await pressBook();
    await waitFor(() => expect(cachedStatus()).toBe("booked"));
    release();
    await waitFor(() => expect(lines().find(([name]) => name === "Flowers")?.[1]).toBeNull());
  });

  it.each([
    ["their one item is at their quote", [480_000]],
    ["they have several", [100, 7]],
  ])("reads the budget no more when %s", async (_what, quotes) => {
    server.state.items = quotes.map((quotedMinor, i) =>
      lineRow({ id: `bit_${i}`, category: "photography", vendorId: "ven_1", quotedMinor }),
    );
    await show();
    const before = server.reads("/budget");
    await pressBook();
    await expectSaid("Booked Luna Photo.");
    await whatIsNotHeldLands();
    expect(server.reads("/budget")).toBe(before);
    expect(lines()).toEqual(stored());
  });

  it("goes in the order they were pressed when the change is first", async () => {
    const release = server.hold(UNLINK);
    await showOpen();
    await unlink();
    await pressBook();
    await whatIsNotHeldLands();
    release();
    await whatIsNotHeldLands();
    await waitFor(() => expect(cachedStatus()).toBe("booked"));
    expect(server.writes()).toEqual([UNLINK, BOOK]);
    await waitFor(() => expect(lines()).toEqual(stored()));
    expect(lines()).toEqual([["Photographer", "ven_1", 480_000]]);
  });

  it("goes in the order they were pressed when the booking is first", async () => {
    const release = server.hold(BOOK);
    await showOpen();
    await pressBook();
    await waitFor(() => expect(server.writes()).toEqual([BOOK]));
    await unlink();
    await whatIsNotHeldLands();
    release();
    await whatIsNotHeldLands();
    await waitFor(() => expect(server.writes()).toEqual([BOOK, UNLINK]));
    await waitFor(() => expect(lines()).toEqual([["Photographer", null, 480_000]]));
    expect(stored()).toEqual(lines());
  });

  it("goes in the order they were pressed when the Undo is first", async () => {
    await showOpen();
    await pressBook();
    await waitFor(() => expect(undoOf()).toBeDefined());
    const release = server.hold(UNBOOK);
    undoOf()!.onClick();
    await unlink();
    await whatIsNotHeldLands();
    release();
    await whatIsNotHeldLands();
    await waitFor(() => expect(server.writes()).toEqual([BOOK, UNBOOK, UNLINK]));
    await waitFor(() => expect(lines()).toEqual([["Photographer", null, 100]]));
    expect(stored()).toEqual(lines());
  });
});

describe("what the page says about money", () => {
  it("sets each candidate's quote against the estimate for the service", async () => {
    const candidate = (id: string, name: string, quotedMinor: number | null, over = {}) =>
      vendorRow({ id, name, category: "photography", status: "quoted", quotedMinor, ...over });
    server.state.vendors = [
      candidate("a", "Luna Photo", 480_000),
      candidate("b", "Sol Studio", 400_000),
      candidate("c", "Ada Films", 350_000, { status: "contacted" }),
      candidate("d", "Snap Happy", null, { status: "researching" }),
    ];
    server.state.items = [
      { ...PHOTOGRAPHER, estimateMinor: 400_000 },
      lineRow({ id: "bit_cars", category: "transport", quotedMinor: null, estimateMinor: null }),
    ];
    await show();
    const tile = (name: string) => nameOf(name).closest("li")!;
    expect(tile("Luna Photo")).toHaveTextContent(`${aud(80_000)} over your estimate`);
    expect(tile("Sol Studio")).toHaveTextContent("Matches your estimate");
    expect(tile("Ada Films")).toHaveTextContent(
      `${statusWord("contacted")} · ${aud(50_000)} under your estimate`,
    );
    expect(tile("Snap Happy")).toHaveTextContent(`${statusWord("researching")}, no quote yet`);
    const toBook = within(screen.getByTestId("vendors-open"));
    expect(toBook.getByText(`3 quotes, ${aud(350_000)} to ${aud(480_000)}`)).toBeInTheDocument();
    expect(toBook.getByText("In your budget, with no price yet")).toBeInTheDocument();
  });

  it("says what each booked vendor has been paid, and what is due next", async () => {
    const hired = (id: string, name: string, category: string) =>
      vendorRow({ id, name, category, status: "booked", quotedMinor: 900_000 });
    server.state.vendors = [
      structuredClone(LUNA),
      hired("hall", "Rosewood Hall", "venue"),
      hired("band", "The Lowtides", "music_entertainment"),
      hired("cake", "Crumb", "cake"),
      hired("cars", "Old Wheels", "transport"),
    ];
    const none = { quotedMinor: null, estimateMinor: null, actualMinor: null };
    server.state.items = [
      lineRow({ id: "i_hall", category: "venue", vendorId: "hall", quotedMinor: 900_000 }),
      lineRow({ id: "i_cake", category: "cake", vendorId: "cake", quotedMinor: 60_000 }),
      lineRow({ id: "i_cars", category: "transport", vendorId: "cars", ...none }),
    ];
    server.state.payments = [
      paymentRow({ id: "p1", budgetItemId: "i_hall", amountMinor: 100_000, paidAt: 9 }),
      paymentRow({ id: "p2", budgetItemId: "i_hall", amountMinor: 500_000, dueAt: "2090-06-01" }),
      paymentRow({ id: "p3", budgetItemId: "i_hall", amountMinor: 300_000, dueAt: "2090-03-01" }),
      paymentRow({ id: "p4", budgetItemId: "i_cake", amountMinor: 60_000, paidAt: 9 }),
    ];
    await show();
    const row = (name: string) => nameOf(name).closest("li")!;
    expect(row("Rosewood Hall")).toHaveTextContent(`${aud(100_000)} of ${aud(900_000)} paid`);
    expect(row("Rosewood Hall")).toHaveTextContent(`${aud(300_000)}due`);
    expect(row("Rosewood Hall")).toHaveTextContent(/Mar.*2090/);
    expect(row("Rosewood Hall")).not.toHaveTextContent(aud(500_000));
    expect(row("The Lowtides")).toHaveTextContent("Not in your budget yet");
    expect(row("Crumb")).toHaveTextContent(`${aud(60_000)}, paid in full`);
    expect(row("Old Wheels")).toHaveTextContent("In your budget, with no price yet");
  });
});

describe("the ways into a service", () => {
  it("opens the form on the service nobody is in, at the name", async () => {
    server.state.items = [lineRow({ category: "transport", quotedMinor: null })];
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Add your own for Transport" }), POINTER);
    expect(screen.getByLabelText("Service")).toHaveValue("transport");
    expect(screen.getByLabelText("Vendor name")).toHaveFocus();
  });

  it("puts a keyboard press on Add vendor in the name", async () => {
    await show();
    const opener = screen.getByRole("button", { name: "Add vendor" });
    opener.focus();
    fireEvent.click(opener, KEYBOARD);
    expect(screen.getByLabelText("Vendor name")).toHaveFocus();
  });

  it("opens a vendor with no quote at their quote", async () => {
    server.state.vendors = [{ ...LUNA, quotedMinor: null, status: "contacted" }];
    await show();
    const [add] = screen.getAllByRole("button", { name: "Add quote from Luna Photo" });
    fireEvent.click(add!, POINTER);
    expect(within(screen.getByTestId("vendor-details")).getByLabelText(/^Quote/)).toHaveFocus();
  });

  it("shuts the fold of declined vendors with the one open in it, who has no Book", async () => {
    server.state.vendors.push(
      vendorRow({ id: "ven_no", name: "Sol", category: "photography", status: "declined" }),
    );
    await show();
    const fold = screen.getByRole("button", { name: /^Declined/ });
    fireEvent.click(fold, POINTER);
    fireEvent.click(nameOf("Sol"), POINTER);
    expect(screen.getByTestId("vendor-details")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Book / })).toEqual([
      screen.getByRole("button", { name: "Book Luna Photo" }),
    ]);
    fireEvent.click(fold, POINTER);
    expect(screen.queryByTestId("vendor-details")).not.toBeInTheDocument();
    expect(fold).toHaveAttribute("aria-expanded", "false");
  });

  it("hands focus to the heading when the open vendor is deleted elsewhere", async () => {
    server.state.vendors.push(structuredClone(HALL));
    await show();
    (await openStatus()).focus();
    setCachedVendors(WEDDING, [structuredClone(HALL)]);
    await waitFor(() => expect(screen.queryByTestId("vendor-details")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /services booked/ })).toHaveFocus(),
    );
  });
});

describe("the add form", () => {
  const ADD = "POST /vendors";
  const open = async (name: string) => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Add vendor" }), POINTER);
    const field = screen.getByLabelText<HTMLInputElement>("Vendor name");
    fireEvent.input(field, { target: { value: name } });
    return field.closest("form")!;
  };

  it("asks for a name, and sends nothing without one", async () => {
    fireEvent.submit(await open("  "));
    expect(await screen.findByText("Say who it is.")).toBeInTheDocument();
    expect(server.writes()).toEqual([]);
  });

  it("adds one vendor for two presses of Enter", async () => {
    const release = server.hold(ADD);
    const form = await open("The Lowtides");
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(server.writes()).toEqual([ADD]));
    release();
    await waitFor(() => expect(cachedStatus("ven_new")).toBe("researching"));
    expect(server.writes()).toEqual([ADD]);
  });

  it("goes to sign-in when the session is over, and says nothing", async () => {
    server.refuse(ADD, 401);
    fireEvent.submit(await open("The Lowtides"));
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledOnce());
    expect(screen.queryByText("Couldn't add that vendor.")).not.toBeInTheDocument();
  });
});

describe("what the page can show", () => {
  it("lists nothing until the budget has answered too", async () => {
    const release = server.hold("GET /budget");
    const shown = show();
    await waitFor(() => expect(peekCachedVendors(WEDDING)).not.toBeNull());
    flush();
    expect(screen.queryByTestId("vendors-open")).not.toBeInTheDocument();
    release();
    await shown;
  });

  it("lists the vendors alone, and books them, when the budget cannot be read", async () => {
    server.state.items = [lineRow({ category: "transport", vendorId: null })];
    server.refuse("GET /budget", 500);
    await show();
    expect(await screen.findByText(/Couldn't load your budget/)).toBeInTheDocument();
    expect(placeOf()).toBe("vendors-open");
    expect(screen.queryByText("Transport")).not.toBeInTheDocument();
    await pressBook();
    await waitFor(() => expect(placeOf()).toBe("vendors-booked"));
    expect(server.state.items).toHaveLength(2);
  });

  it("says a viewer's vendor is quoted once, beside the quote", async () => {
    await show(false);
    fireEvent.click(nameOf(), POINTER);
    expect(within(screen.getByTestId("vendor-details")).getAllByText(/quoted/i)).toHaveLength(1);
  });

  it("shows a viewer every vendor and no control that writes", async () => {
    server.state.vendors = [
      structuredClone(LUNA),
      { ...HALL, status: "booked" },
      vendorRow({ id: "ven_other", name: "Oak Barn", category: "venue" }),
      vendorRow({ id: "ven_no", name: "Sol", category: "photography", status: "declined" }),
    ];
    server.state.items = [structuredClone(PHOTOGRAPHER), lineRow({ category: "transport" })];
    await show(false);
    for (const fold of screen.getAllByRole("button", { name: /^(Others|Declined)/ }))
      fireEvent.click(fold, POINTER);
    for (const name of ["Luna Photo", "Rosewood Hall", "Oak Barn", "Sol"]) {
      fireEvent.click(nameOf(name), POINTER);
      expect(
        screen.queryAllByRole("button").filter((el) => !el.hasAttribute("aria-expanded")),
      ).toEqual([]);
    }
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("vendors-open")).getByText("Transport")).toBeInTheDocument();
    expect(server.writes()).toEqual([]);
  });
});
