import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

const spies = vi.hoisted(() => ({
  invalidateGuests: vi.fn(),
  invalidateHouseholds: vi.fn(),
  scheduleChanged: vi.fn(),
  guestListChanged: vi.fn(),
}));
vi.mock("../../src/lib/guests-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateGuests: spies.invalidateGuests,
}));
vi.mock("../../src/lib/households-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateHouseholds: spies.invalidateHouseholds,
}));
vi.mock("../../src/lib/schedule-changed", () => ({ scheduleChanged: spies.scheduleChanged }));
vi.mock("../../src/lib/guest-list-changed", () => ({ guestListChanged: spies.guestListChanged }));

import {
  ensureEventsLoaded,
  eventsFailedAccessor,
  invalidateEvents,
  patchCachedEvent,
} from "../../src/lib/events-store";
import { confirmNavigation } from "../../src/lib/unsaved-guard";
import {
  cardButton,
  cardOf,
  choosePhoto,
  drawEvents,
  eventsRead,
  formGone,
  listed,
  openEvents,
  openForm,
  openNewForm,
  pickDay,
  pressDelete,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import {
  CEREMONY,
  createEventServer,
  EMPTY_PLAN,
  eventRow,
  heldBack,
  json,
  RECEPTION,
  WEDDING,
} from "../test-support/event-server";
import { redirectSpy, toastError, toastSuccess } from "../test-support/mocks";

const value = (label: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label).value;
const dialog = (name?: string | RegExp) => screen.findByRole("dialog", { name });
const alertSaying = (words: RegExp) =>
  waitFor(() => {
    const said = screen.getAllByRole("alert").find((el) => words.test(el.textContent ?? ""));
    if (!said) throw new Error(`no alert says ${words}`);
    return said;
  });

let confirm: ReturnType<typeof vi.fn>;

beforeEach(() => {
  confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  resetEventPage();
  for (const spy of Object.values(spies)) spy.mockReset();
  vi.unstubAllGlobals();
});

describe("a save", () => {
  it("stores the open event at once, closes its form and says so by its name", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();

    await formGone();
    expect(server.applies()).toEqual([{ changeId: expect.any(String) }]);
    expect(within(cardOf("Ceremony")).getByText("12 Chapel Street")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Ceremony saved"));
    expect(document.activeElement).toBe(cardButton("Ceremony"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("sends only the events, with scope: 'events'", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await formGone();

    const [sent] = server.previews();
    expect(sent).toMatchObject({ scope: "events", removeManual: true, baseRevision: "rev_1" });
    expect(sent!.desiredState.families).toEqual([]);
    expect(sent!.desiredState.events.map(({ id, address }) => [id, address])).toEqual([
      ["evt_1", "12 Chapel Street"],
      ["evt_2", "The Grounds"],
    ]);
  });

  it("no dialog when nothing is lost, whatever the warnings say", async () => {
    const server = createEventServer([]);
    server.state.preview = {
      loses: false,
      warnings: ["Once applied, 40 guests on the list are invited to no event."],
    };
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    pressSave();
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    await formGone();
  });

  it("closes with nothing sent when nothing was changed", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    pressSave();
    await formGone();
    expect(server.previews()).toEqual([]);
    expect(document.activeElement).toBe(cardButton("Ceremony"));
  });

  it("asks before a stored text goes, and Cancel keeps the form as typed", async () => {
    const server = createEventServer([
      { ...CEREMONY, gettingThere: "Park on Sample Lane." },
      RECEPTION,
    ]);
    server.state.preview = {
      loses: true,
      warnings: ['Event "Ceremony" would lose its getting-there notes.'],
    };
    await openEvents(server);
    await openForm("Ceremony");
    type(/^Getting there/, "");
    type("Address", "12 Chapel Street");
    pressSave();

    const asked = await dialog("Save Ceremony?");
    expect(asked).toHaveTextContent("would lose its getting-there notes");
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.applies()).toEqual([]);
    expect(value("Address")).toBe("12 Chapel Street");
    expect(value(/^Getting there/)).toBe("");

    pressSave();
    fireEvent.click(within(await dialog("Save Ceremony?")).getByRole("button", { name: "Save" }));
    await formGone();
    expect(server.applies()).toHaveLength(1);
  });

  it("asks when the API does not say whether anything is lost", async () => {
    const server = createEventServer();
    server.state.preview = { loses: undefined };
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await dialog("Save Ceremony?");
    expect(server.applies()).toEqual([]);
  });

  it("one save at a time, however often it is pressed", async () => {
    const server = createEventServer();
    const { wait, release } = heldBack();
    server.on.preview = () => wait.then(() => undefined as never);
    await openEvents(server);
    const form = await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    fireEvent.submit(form);
    fireEvent.click(screen.getByRole("button", { name: /^Sav/ }));
    fireEvent.submit(form);
    release();
    await formGone();
    expect(server.previews()).toHaveLength(1);
    expect(server.applies()).toHaveLength(1);
  });

  it("holds Close, Cancel and another event while it is out", async () => {
    const server = createEventServer();
    const { wait, release } = heldBack();
    server.on.preview = () => wait.then(() => undefined as never);
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(cardButton("Reception"));
    expect(value("Name")).toBe("Ceremony");
    expect(confirm).not.toHaveBeenCalled();
    release();
    await formGone();
    expect(server.state.events[0]!.address).toBe("12 Chapel Street");
  });

  it("follows the event to its day", async () => {
    const server = createEventServer([
      CEREMONY,
      RECEPTION,
      eventRow({
        id: "evt_3",
        name: "Farewell brunch",
        sortOrder: 2,
        startAt: "2026-11-16T10:00:00+11:00",
        endAt: "",
      }),
    ]);
    await openEvents(server);
    await openForm("Farewell brunch");
    await pickDay(/^Date/, /12 November 2026/);
    pressSave();
    await formGone();
    expect(listed()).toEqual(["Farewell brunch", "Ceremony", "Reception"]);
    expect(document.activeElement).toBe(cardButton("Farewell brunch"));
    expect(cardOf("Farewell brunch").closest("[data-day]")).toHaveTextContent("12 November");
  });

  it("reads again what an event feeds, and leaves the households alone", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Name", "Wedding ceremony");
    pressSave();
    await formGone();
    expect(spies.invalidateGuests).toHaveBeenCalledWith(WEDDING);
    expect(spies.scheduleChanged).toHaveBeenCalledWith(WEDDING);
    expect(spies.guestListChanged).toHaveBeenCalledWith(WEDDING);
    expect(spies.invalidateHouseholds).not.toHaveBeenCalled();
  });

  it("saves again with the head read after the last save", async () => {
    const server = createEventServer();
    await openEvents(server);
    for (const address of ["12 Chapel Street", "14 Chapel Street"]) {
      await openForm("Ceremony");
      type("Address", address);
      pressSave();
      await formGone();
    }
    expect(server.previews().map(({ baseRevision }) => baseRevision)).toEqual(["rev_1", "rev_2"]);
  });

  it("saves around an event stored before the checks, says what to fix, and holds a changed field", async () => {
    const legacy = {
      ...CEREMONY,
      startAt: "2026-11-14T15:00",
      endAt: "2026-11-14T17:00",
      timezone: "AEST",
    };
    const server = createEventServer([legacy, RECEPTION]);
    await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    pressSave();
    await formGone();
    expect(server.previews()[0]!.desiredState.events[0]).toMatchObject({
      startAt: "2026-11-14T15:00",
      endAt: "2026-11-14T17:00",
      timezone: "AEST",
    });

    await openForm("Ceremony");
    const warning = screen.getByText(/These saved details need fixing/).closest("div")!;
    for (const message of [
      "Re-enter the start time.",
      "Re-enter the end time.",
      "Choose a timezone from the list.",
    ]) {
      expect(warning).toHaveTextContent(message);
    }
    type("Address", "12 Chapel Street");
    pressSave();
    await formGone();
    expect(server.applies()).toHaveLength(2);

    await openForm("Ceremony");
    type("Name", "   ");
    pressSave();
    expect(await screen.findByText("Event name is required.")).toBeVisible();
    expect(server.applies()).toHaveLength(2);
  });

  it("saves past another event's fault, which can be opened and fixed", async () => {
    const server = createEventServer([
      CEREMONY,
      { ...RECEPTION, name: "Ceremony", slug: "ceremony-2" },
      eventRow({ id: "evt_3", name: "Brunch", sortOrder: 2, startAt: "2026-11-15T10:00:00+11:00" }),
    ]);
    await openEvents(server);
    await openForm("Brunch");
    type("Address", "The Old Grounds");
    pressSave();
    await formGone();
    expect(server.applies()).toHaveLength(1);

    fireEvent.click(document.querySelector<HTMLElement>('[data-pick="evt_2"]')!, { detail: 1 });
    await waitFor(() => screen.getByLabelText("Name"));
    type("Name", "Reception");
    pressSave();
    await formGone();
    expect(listed()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });
});

describe("a delete", () => {
  it("asks, with what goes, and sends nothing to store until then", async () => {
    const server = createEventServer([CEREMONY, { ...RECEPTION, imageUrl: "/api/photos/r" }]);
    server.state.preview = {
      invitationRemoves: 40,
      replyRemoves: 12,
      budgetLinesLost: 1,
      warnings: ["This change clears 32 seats from the seating chart."],
    };
    await openEvents(server);
    await openForm("Reception");
    pressDelete();

    const asked = await dialog("Delete Reception?");
    for (const goes of ["40 invitations", "12 replies", "1 budget item", "photo", "32 seats"]) {
      expect(asked).toHaveTextContent(goes);
    }
    expect(server.previews()).toHaveLength(1);
    expect(server.applies()).toEqual([]);
    fireEvent.click(within(asked).getByRole("button", { name: "Delete event" }));

    await waitFor(() => expect(listed()).toEqual(["Ceremony"]));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Reception deleted"));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /1 event/ }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks even when the API says nothing is lost", async () => {
    const server = createEventServer();
    server.state.preview = { loses: false };
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await dialog("Delete Reception?");
    expect(server.applies()).toEqual([]);
  });

  it("a cancelled delete changes nothing", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    pressDelete();
    const asked = await dialog("Delete Reception?");
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.applies()).toEqual([]);
    expect(value("Address")).toBe("The Old Grounds");
    expect(listed()).toEqual(["Ceremony", "Reception"]);

    pressSave();
    await formGone();
    expect(
      server
        .previews()
        .at(-1)!
        .desiredState.events.map(({ id, address }) => [id, address]),
    ).toEqual([
      ["evt_1", "St Mary's"],
      ["evt_2", "The Old Grounds"],
    ]);
  });

  it("goes ahead with a form that could not be saved, and with a name it was stored without", async () => {
    const server = createEventServer([CEREMONY, { ...RECEPTION, name: "" }]);
    await openEvents(server);
    await openForm("Untitled event");
    type(/^Starts/, "");
    pressDelete();
    const asked = await dialog("Delete this event?");
    fireEvent.click(within(asked).getByRole("button", { name: "Delete event" }));
    await waitFor(() => expect(listed()).toEqual(["Ceremony"]));
  });

  it("the last event confirms the count", async () => {
    const server = createEventServer([CEREMONY]);
    await openEvents(server);
    await openForm("Ceremony");
    pressDelete();
    const asked = await dialog("Delete Ceremony?");
    expect(asked).toHaveTextContent(/only event/);
    fireEvent.click(within(asked).getByRole("button", { name: "Delete event" }));
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    expect(server.applies()[0]).toMatchObject({ confirmClears: { events: 1, households: 0 } });
    expect(await screen.findByText("No events yet")).toBeVisible();
  });

  it("sends the linked tasks the organiser chose to remove", async () => {
    const server = createEventServer();
    server.state.preview = {
      plan: {
        ...EMPTY_PLAN,
        eventRemoves: [{ id: "evt_2", name: "Reception" }],
        linkedTasks: [
          {
            id: "task_1",
            title: "Speeches",
            eventId: "evt_2",
            frozenRunAt: null,
            frozenTimezone: null,
          },
        ],
      },
    };
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    const asked = await dialog("Delete Reception?");
    expect(asked).toHaveTextContent("Speeches");
    fireEvent.click(within(asked).getByRole("checkbox"));
    fireEvent.click(within(asked).getByRole("button", { name: "Delete event" }));
    await waitFor(() =>
      expect(server.applies()).toEqual([
        { changeId: expect.any(String), removeLinkedTasks: ["task_1"] },
      ]),
    );
    await waitFor(() => expect(spies.scheduleChanged).toHaveBeenCalledWith(WEDDING));
  });
});

describe("a save that is refused", () => {
  async function saveAddress(server: ReturnType<typeof createEventServer>) {
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
  }

  it.each([
    ["before the check", "preview", "stale_draft"],
    ["between the check and the store", "apply", "head_moved"],
  ] as const)(
    "keeps the form and offers a reload when the head moved %s",
    async (_when, step, reason) => {
      const server = createEventServer();
      server.on[step] = () => json({ error: "State changed", reason }, 409);
      await saveAddress(server);
      const said = await alertSaying(/Someone else changed the events/);
      const reload = screen.getByRole("button", { name: "Reload and keep my edits" });
      expect(said.contains(reload)).toBe(false);
      expect(value("Address")).toBe("12 Chapel Street");
      expect(server.state.events[0]!.address).toBe("St Mary's");
    },
  );

  it("keeps my edits, on top of theirs, and goes to Save", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.coHost(([ceremony, reception]) => [
      { ...ceremony!, description: "Doors at half past two." },
      reception!,
      eventRow({ id: "evt_3", name: "Mehndi", sortOrder: 2, startAt: "2026-11-15T10:00:00+11:00" }),
    ]);
    pressSave();
    fireEvent.click(await screen.findByRole("button", { name: "Reload and keep my edits" }));

    await waitFor(() => expect(value("Description")).toBe("Doors at half past two."));
    expect(value("Address")).toBe("12 Chapel Street");
    expect(listed()).toEqual(["Ceremony", "Reception", "Mehndi"]);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" })),
    );
    pressSave();
    await formGone();
    expect(server.state.events[0]).toMatchObject({
      address: "12 Chapel Street",
      description: "Doors at half past two.",
    });
    expect(server.previews().at(-1)!.baseRevision).toBe("rev_2");
  });

  it("the open event went, so its form closes and the page says why", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    server.coHost(([ceremony]) => [ceremony!]);
    pressSave();
    fireEvent.click(await screen.findByRole("button", { name: "Reload and keep my edits" }));
    await formGone();
    expect(screen.getByText(/Someone else deleted Reception/)).toBeVisible();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /1 event/ }));
    expect(confirmNavigation()).toBe(true);
  });

  it("says another save is going through, and offers no reload", async () => {
    const server = createEventServer();
    server.on.apply = () =>
      json({ error: "Another change is being applied", reason: "change_in_progress" }, 409);
    await saveAddress(server);
    await alertSaying(/Another save is going through/);
    expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull();
    server.on.apply = undefined;
    pressSave();
    await formGone();
  });

  it.each(["preview", "apply"] as const)(
    "keeps the edits and asks for a minute's wait when the %s is one too many",
    async (step) => {
      const server = createEventServer();
      server.on[step] = () => json({ error: "Too many requests" }, 429);
      await saveAddress(server);
      await alertSaying(
        /Too many changes at once\. Your edits are still here\. Wait a minute, then press Save again\./,
      );
      expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull();
      expect(value("Address")).toBe("12 Chapel Street");
      server.on[step] = undefined;
      pressSave();
      await formGone();
      expect(server.state.events[0]!.address).toBe("12 Chapel Street");
    },
  );

  it("asks for a minute's wait when a delete is one too many", async () => {
    const server = createEventServer();
    server.on.preview = () => json({ error: "Too many requests" }, 429);
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await alertSaying(/Too many changes at once\. Wait a minute, then press Delete again\./);
    expect(server.state.events).toHaveLength(2);
  });

  it("asks for Save again, not a reload, when it waited too long", async () => {
    const server = createEventServer();
    server.on.apply = () => json({ error: "expired", reason: "preview_expired" }, 409);
    await saveAddress(server);
    await alertSaying(/Press Save again/);
    expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull();
    expect(value("Address")).toBe("12 Chapel Street");
  });

  it("says why in the API's words, or that the events changed when it gives none", async () => {
    const server = createEventServer();
    server.on.apply = () => json({ error: "This wedding has too many events." }, 409);
    await saveAddress(server);
    await alertSaying(/This wedding has too many events\./);
    expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull();
    server.on.apply = () => json({}, 409);
    pressSave();
    await alertSaying(/The events changed elsewhere/);
  });

  it("keeps the form when the API cannot be reached", async () => {
    const server = createEventServer();
    server.on.preview = () => Promise.reject(new TypeError("Failed to fetch"));
    await saveAddress(server);
    await alertSaying(/Couldn't save Ceremony\. Try again\./);
    expect(value("Address")).toBe("12 Chapel Street");
  });

  it("goes to sign-in, with the form dropped, when the session ended", async () => {
    const server = createEventServer();
    server.on.preview = () => json({}, 401);
    await saveAddress(server);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });
});

describe("a photo", () => {
  it("a photo alone: no check, no history entry, only the upload", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    const file = choosePhoto();
    expect(server.photos()).toEqual([]);
    pressSave();
    await formGone();
    expect(server.previews()).toEqual([]);
    expect(server.applies()).toEqual([]);
    expect(server.photos()).toEqual([{ method: "POST", path: "/events/evt_1/image", body: file }]);
    expect(cardOf("Ceremony").querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("https://api.test/api/photos/evt_1"),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Ceremony saved");
  });

  it("is removed on Save, after Remove has shown it gone", async () => {
    const server = createEventServer([{ ...CEREMONY, imageUrl: "/api/photos/evt_1" }, RECEPTION]);
    await openEvents(server);
    const form = await openForm("Ceremony");
    expect(form.querySelector("img")).not.toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Remove photo" }));
    expect(form.querySelector("img")).toBeNull();
    expect(server.photos()).toEqual([]);
    pressSave();
    await formGone();
    expect(server.photos()).toEqual([
      { method: "DELETE", path: "/events/evt_1/image", body: undefined },
    ]);
    expect(server.previews()).toEqual([]);
    expect(cardOf("Ceremony").querySelector("img")).toBeNull();
  });

  it("goes with Cancel, which uploads nothing", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await formGone();
    const form = await openForm("Ceremony");
    expect(form.querySelector("img")).toBeNull();
    pressSave();
    await formGone();
    expect(server.photos()).toEqual([]);
  });

  it("a refused photo keeps the form, says the details are saved, and goes alone next time", async () => {
    const server = createEventServer();
    server.on.photo = () => json({ error: "Too large" }, 413);
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    choosePhoto();
    pressSave();
    await alertSaying(/The details are saved, but the photo is not/);
    expect(server.applies()).toHaveLength(1);
    expect(value("Address")).toBe("12 Chapel Street");
    expect(toastError).not.toHaveBeenCalled();

    server.on.photo = undefined;
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await formGone();
    expect(server.applies()).toHaveLength(1);
    expect(server.photos()).toHaveLength(2);
  });

  it("a new event's photo goes to the id the store gave it, after its details", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    const file = choosePhoto();
    pressSave();
    await formGone();
    expect(server.photos()).toEqual([
      { method: "POST", path: "/events/evt_made_1/image", body: file },
    ]);
    const paths = server.calls.map(({ path }) => path);
    expect(paths.indexOf("/changes/apply")).toBeLessThan(paths.indexOf("/events/evt_made_1/image"));
    expect(document.activeElement).toBe(cardButton("Mehndi"));
  });

  it("no id came back, so the page says the event is saved and its photo is not", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    choosePhoto();
    server.on.apply = () => json({ summary: { changeId: "chg" }, revision: "rev_1" });
    pressSave();
    await formGone();
    expect(server.photos()).toEqual([]);
    expect(screen.getByText(/Mehndi is saved, but its photo is not/)).toBeVisible();
    expect(confirmNavigation()).toBe(true);
  });
});

describe("the reload after a save", () => {
  it("saved but not reloaded: says so, keeps no form, and starts afresh on the next visit", async () => {
    const server = createEventServer();
    const first = await openEvents(server);
    await openForm("Ceremony");
    type("Name", "Wedding ceremony");
    server.on.events = () => json({ error: "Internal error" }, 500);
    pressSave();
    await alertSaying(/Saved, but .*Refresh/);
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add event" })).toBeNull();
    expect(confirmNavigation()).toBe(true);

    first.unmount();
    server.on.events = undefined;
    await openEvents(server);
    expect(listed()).toEqual(["Wedding ceremony", "Reception"]);
  });

  it("drops the form before signing in again when the reload finds the session expired", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Name", "Wedding ceremony");
    server.on.events = () => Promise.reject(new Error("AuthExpiredError"));
    pressSave();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(confirmNavigation()).toBe(true);
  });
});

describe("the read before anything is edited", () => {
  it("reads the change head, then the events only — not the guests or the households", async () => {
    const server = createEventServer();
    await openEvents(server);
    expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head", "/events"]);
  });

  it("shows a load error, not a list, when the head cannot be read", async () => {
    const server = createEventServer();
    server.on.head = () => json({ error: "Internal error" }, 500);
    drawEvents(server);
    await alertSaying(/Couldn't load your events/);
    expect(eventsFailedAccessor(WEDDING)()).toBe(true);
    expect(screen.queryByRole("button", { name: "Add event" })).toBeNull();
    expect(screen.queryByText("No events yet")).toBeNull();
  });

  it("shows a load error instead of an empty list when the events load resolves stale", async () => {
    const server = createEventServer();
    const { wait, release } = heldBack();
    server.on.events = () => wait.then(() => json([CEREMONY]));
    drawEvents(server);
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(1));
    invalidateEvents(WEDDING);
    release();
    await alertSaying(/Couldn't load your events/);
    expect(listed()).toEqual([]);
  });

  it("loads the events fresh after the head, even with a warm cache", async () => {
    await ensureEventsLoaded(WEDDING, async () => [{ ...CEREMONY, name: "Old ceremony" }]);
    const server = createEventServer();
    await openEvents(server);
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
    expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head", "/events"]);
  });

  async function openOnceAndClose(server: ReturnType<typeof createEventServer>) {
    const first = await openEvents(server);
    await waitFor(() => expect(listed()).toHaveLength(2));
    first.unmount();
    server.calls.length = 0;
  }

  it("reopens on the events it read after the head, sending nothing before they are drawn", async () => {
    const server = createEventServer();
    await openOnceAndClose(server);
    drawEvents(server);
    expect(listed()).toEqual(["Ceremony", "Reception"]);
    expect(server.calls).toEqual([]);
    await waitFor(() => expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head"]));
  });

  it("reads the events again when the cached ones changed since the head was read", async () => {
    const server = createEventServer();
    await openOnceAndClose(server);
    patchCachedEvent(WEDDING, "evt_1", { imageUrl: "/img.jpg" });
    drawEvents(server);
    await waitFor(() =>
      expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head", "/events"]),
    );
  });

  it("keeps the edits and says the events are stale when the head moved under them", async () => {
    const server = createEventServer();
    await openOnceAndClose(server);
    const { wait, release } = heldBack();
    server.on.head = () => wait.then(() => json({ revision: "rev_moved" }));
    drawEvents(server);
    await openForm("Ceremony");
    type("Name", "Wedding ceremony");
    await waitFor(() => expect(server.sentTo("/changes/head")).toHaveLength(1));
    release();
    await alertSaying(/Someone else changed the events/);
    expect(value("Name")).toBe("Wedding ceremony");
    expect(server.sentTo("/events")).toHaveLength(0);
  });

  it("keeps a rename made while the moved head's events are read, with the form still open", async () => {
    const server = createEventServer([CEREMONY]);
    const first = await openEvents(server);
    first.unmount();
    server.calls.length = 0;
    server.coHost((events) => [...events, RECEPTION]);
    const { wait, release } = heldBack();
    server.on.events = () => wait.then(() => undefined as never);
    drawEvents(server);
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(1));
    const form = await openForm("Ceremony");
    type("Name", "Wedding ceremony");
    release();
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
    await eventsRead(server);
    expect(form.isConnected).toBe(true);
    expect(value("Name")).toBe("Wedding ceremony");
    expect(screen.queryByText(/Someone else changed the events/)).toBeNull();
    pressSave();
    await formGone();
    expect(server.previews()[0]).toMatchObject({ baseRevision: "rev_2" });
    expect(listed()).toEqual(["Wedding ceremony", "Reception"]);
  });

  it("stops showing cached events when the head is refused once drawn", async () => {
    const server = createEventServer();
    await openOnceAndClose(server);
    server.on.head = () => json({ error: "Forbidden" }, 403);
    drawEvents(server);
    expect(listed()).toHaveLength(2);
    await alertSaying(/You can no longer edit the events/);
    expect(listed()).toEqual([]);
  });

  it("reads nothing more when the page closed before the head answered", async () => {
    const server = createEventServer();
    await openOnceAndClose(server);
    const { wait, release } = heldBack();
    const answered = vi.fn(() => json({ revision: "rev_moved" }));
    server.on.head = () => wait.then(answered);
    const second = drawEvents(server);
    await waitFor(() => expect(server.sentTo("/changes/head")).toHaveLength(1));
    second.unmount();
    release();
    await waitFor(() => expect(answered).toHaveBeenCalled());
    await vi.waitFor(async () => {
      await Promise.resolve();
      expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head"]);
    });
  });
});
