import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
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
const downloadBlobMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/download", () => ({
  downloadBlob: downloadBlobMock,
  downloadCsv: vi.fn(),
}));
vi.mock("../../src/components/ImportPanel", () => ({
  default: (props: { kind: string }) => <p data-testid="import">{props.kind}</p>,
}));

import { invalidateEvents, setCachedEvents } from "../../src/lib/events-store";
import { ensureRsvpsLoaded, type RsvpEvent } from "../../src/lib/rsvps-store";
import { confirmNavigation } from "../../src/lib/unsaved-guard";
import {
  cardButton,
  cardOf,
  choosePhoto,
  drawEvents,
  formGone,
  listed,
  NARROW,
  openEvents,
  openForm,
  openNewForm,
  resetEventPage,
  type,
} from "../test-support/event-page";
import {
  CEREMONY,
  createEventServer,
  eventRow,
  json,
  RECEPTION,
  WEDDING,
} from "../test-support/event-server";
import { authFetchMock, toastError, toastSuccess } from "../test-support/mocks";

const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;

const link = (href: string) => ({ href, onOpen: vi.fn() });

const replies = (id: string, over: Partial<RsvpEvent> = {}): RsvpEvent =>
  ({
    id,
    name: "Ceremony",
    invited: 10,
    attending: 6,
    declined: 1,
    maybe: 1,
    responded: 8,
    noResponse: 2,
    guests: [],
    ...over,
  }) as unknown as RsvpEvent;

let confirm: ReturnType<typeof vi.fn>;

beforeEach(() => {
  confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  resetEventPage();
  downloadBlobMock.mockReset();
  vi.unstubAllGlobals();
});

describe("the list", () => {
  it("has a heading that counts the events and the days, and no filler line", async () => {
    await openEvents(createEventServer());
    expect(screen.getByRole("heading", { name: "2 events on one day" })).toBeVisible();
    expect(screen.queryByText("The day, hour by hour")).toBeNull();
  });

  it("renders the events in the API's order, whatever their stored numbers say", async () => {
    await openEvents(
      createEventServer([
        { ...CEREMONY, sortOrder: 7 },
        { ...RECEPTION, sortOrder: 2 },
      ]),
    );
    expect(listed()).toEqual(["Ceremony", "Reception"]);
  });

  it("has no drag handle", async () => {
    await openEvents(createEventServer());
    expect(screen.queryByRole("button", { name: /drag|move|reorder/i })).toBeNull();
    expect(document.querySelector("[aria-roledescription]")).toBeNull();
  });

  it("has one heading a day, in clock order, even where a start has no offset", async () => {
    await openEvents(
      createEventServer([
        { ...CEREMONY, startAt: "2026-11-14T09:00", endAt: "" },
        RECEPTION,
        eventRow({ id: "evt_3", name: "Brunch", startAt: "2026-11-15T10:00:00+11:00", endAt: "" }),
      ]),
    );
    const days = [...document.querySelectorAll<HTMLElement>("[data-day]")];
    expect(days.map((day) => within(day).getByRole("heading").textContent)).toEqual([
      "14 NovemberSaturday",
      "15 NovemberSunday",
    ]);
    expect(within(days[0]!).getByRole("button", { name: "Ceremony" })).toBeVisible();
    expect(cardOf("Ceremony")).toHaveTextContent("9 am");
    expect(screen.getByRole("heading", { name: "3 events over 2 days" })).toBeVisible();
  });

  it("gives the year where the events fall in more than one", async () => {
    await openEvents(
      createEventServer([
        CEREMONY,
        eventRow({ id: "evt_3", name: "Party", startAt: "2027-01-02T10:00:00+11:00", endAt: "" }),
      ]),
    );
    expect(screen.getByText("14 November 2026")).toBeVisible();
    expect(screen.getByText("2 January 2027")).toBeVisible();
  });

  it("puts a start with no real date last, under No date yet", async () => {
    await openEvents(
      createEventServer([CEREMONY, { ...RECEPTION, startAt: "2026-02-30T10:00:00+11:00" }]),
    );
    const last = [...document.querySelectorAll<HTMLElement>("[data-day]")].at(-1)!;
    expect(within(last).getByRole("heading")).toHaveTextContent("No date yet");
    expect(within(last).getByRole("button", { name: "Reception" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "2 events on one day" })).toBeVisible();
  });

  it("says there are no events, and offers an editor the first one", async () => {
    await openEvents(createEventServer([]));
    expect(await screen.findByText("No events yet")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Add event" })).toHaveLength(1);
    await openNewForm();
  });
});

describe("the replies on a card", () => {
  it("replies wait: a hollow bar, no counts, and never Nobody invited", async () => {
    await openEvents(createEventServer());
    const card = cardOf("Ceremony");
    expect(card.querySelector("[data-replies='waiting']")).not.toBeNull();
    expect(card).not.toHaveTextContent(/invited|coming|no reply/i);
  });

  it("shows no counts and no bar after a read that failed", async () => {
    await ensureRsvpsLoaded(WEDDING, async () => {
      throw new Error("no");
    }).catch(() => {});
    await openEvents(createEventServer());
    const card = cardOf("Ceremony");
    expect(card.querySelector("[data-replies]")).toBeNull();
    expect(card).not.toHaveTextContent(/invited|coming|no reply/i);
  });

  it("counts each kind of reply, and says so where nobody is invited", async () => {
    await ensureRsvpsLoaded(WEDDING, async () => ({
      events: [replies("evt_1"), replies("evt_2", { invited: 0 })],
      withBadges: false,
    }));
    await openEvents(createEventServer());
    const card = cardOf("Ceremony");
    for (const words of ["6 coming", "1 maybe", "1 can't come", "2 no reply"]) {
      expect(card).toHaveTextContent(words);
    }
    expect(cardOf("Reception")).toHaveTextContent("Nobody invited yet");
  });

  it("says Nobody invited for an event the replies do not know", async () => {
    await ensureRsvpsLoaded(WEDDING, async () => ({
      events: [replies("evt_1")],
      withBadges: false,
    }));
    await openEvents(createEventServer());
    expect(cardOf("Reception")).toHaveTextContent("Nobody invited yet");
  });
});

describe("the links on a card", () => {
  it("lead to the event's replies, and to the run sheet and seating the plan has", async () => {
    const toReplies = link("#/replies/evt_1");
    const runSheet = link("#/run-sheet");
    const seating = link("#/seating");
    await openEvents(createEventServer(), {
      replies: (eventId) => (eventId === "evt_1" ? toReplies : link("#/other")),
      runSheet,
      seating,
    });
    const card = within(cardOf("Ceremony"));
    expect(card.getByRole("link", { name: "Replies for Ceremony" })).toHaveAttribute(
      "href",
      "#/replies/evt_1",
    );
    expect(card.getByRole("link", { name: "Run sheet for Ceremony" })).toHaveAttribute(
      "href",
      "#/run-sheet",
    );
    fireEvent.click(card.getByRole("link", { name: "Seating for Ceremony" }));
    expect(seating.onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("leaves out the run sheet and seating a plan does not have", async () => {
    await openEvents(createEventServer(), { replies: () => link("#/replies") });
    const links = within(cardOf("Ceremony")).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Replies"]);
  });
});

describe("opening and leaving an event", () => {
  it("opens the event's form in the side column, and closes it on a second press", async () => {
    await openEvents(createEventServer());
    const form = await openForm("Ceremony");
    expect(form.closest("aside")).not.toBeNull();
    expect(cardButton("Ceremony")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(cardButton("Ceremony"), { detail: 1 });
    await formGone();
    expect(cardButton("Ceremony")).toHaveAttribute("aria-expanded", "false");
  });

  it("opens it under its own card where there is no side column", async () => {
    await openEvents(createEventServer(), { width: () => NARROW });
    const form = await openForm("Reception");
    expect(form.closest("aside")).toBeNull();
    expect(cardOf("Reception").contains(form)).toBe(true);
  });

  it("hands focus back to the event's card on Close and on Cancel", async () => {
    await openEvents(createEventServer());
    for (const name of ["Close", "Cancel"]) {
      await openForm("Reception");
      fireEvent.click(screen.getByRole("button", { name }));
      await formGone();
      expect(document.activeElement).toBe(cardButton("Reception"));
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  const waysOut: [string, () => void][] = [
    ["Close", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["another event", () => fireEvent.click(cardButton("Reception"), { detail: 1 })],
    ["Add event", () => fireEvent.click(screen.getByRole("button", { name: "Add event" }))],
    ["Spreadsheet", () => fireEvent.click(screen.getByRole("button", { name: "Spreadsheet" }))],
  ];

  it.each(waysOut)(
    "asks before leaving by %s, and staying keeps the form and focus",
    async (_, leave) => {
      confirm.mockReturnValue(false);
      await openEvents(createEventServer());
      const form = await openForm("Ceremony");
      const address = screen.getByLabelText<HTMLInputElement>("Address");
      address.focus();
      type("Address", "12 Chapel Street");
      leave();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm.mock.calls[0]![0]).toMatch(/unsaved changes to Ceremony/);
      expect(form.isConnected).toBe(true);
      expect(address.value).toBe("12 Chapel Street");
      expect(document.activeElement).toBe(address);
    },
  );

  it("drops what was typed when the answer is yes", async () => {
    await openEvents(createEventServer());
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    fireEvent.click(cardButton("Reception"), { detail: 1 });
    await waitFor(() => expect(value("Name")).toBe("Reception"));
    await openForm("Ceremony");
    expect(value("Address")).toBe("St Mary's");
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("asks before a link to another page, and before the tab closes, only while something is unsaved", async () => {
    await openEvents(createEventServer());
    const leaveTab = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await openForm("Ceremony");
    expect(confirmNavigation()).toBe(true);
    expect(leaveTab()).toBe(false);
    expect(confirm).not.toHaveBeenCalled();

    type("Address", "12 Chapel Street");
    flush();
    confirm.mockReturnValue(false);
    expect(confirmNavigation()).toBe(false);
    expect(confirm.mock.calls[0]![0]).toMatch(/unsaved changes to Ceremony/);
    expect(leaveTab()).toBe(true);

    type("Address", "St Mary's");
    flush();
    expect(confirmNavigation()).toBe(true);
    expect(leaveTab()).toBe(false);
  });

  it("a held photo is unsaved, and is asked about in words about this event", async () => {
    await openEvents(createEventServer());
    await openForm("Reception");
    choosePhoto();
    flush();
    confirm.mockReturnValue(false);
    expect(confirmNavigation()).toBe(false);
    expect(confirm.mock.calls[0]![0]).toMatch(/unsaved changes to Reception/);
  });

  it("asks nothing about a new event with nothing in it, and leaves none behind", async () => {
    const server = createEventServer();
    await openEvents(server);
    const form = await openNewForm();
    expect(within(form).queryByRole("button", { name: "Delete" })).toBeNull();
    flush();
    expect(confirmNavigation()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await formGone();
    expect(confirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add event" }));

    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await formGone();
    expect(server.previews()[0]!.desiredState.events).toHaveLength(2);
  });

  it("asks about a new event once something is typed in it", async () => {
    confirm.mockReturnValue(false);
    await openEvents(createEventServer());
    await openNewForm();
    type("Name", "Mehndi");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm.mock.calls[0]![0]).toMatch(/unsaved new event/);
    expect(value("Name")).toBe("Mehndi");
  });
});

describe("what is still to fill in", () => {
  it("lists each event's gaps, and opens the form at the one pressed", async () => {
    await openEvents(
      createEventServer([
        {
          ...CEREMONY,
          dressCodeDescription: "Black tie",
          imageUrl: "/api/photos/c",
        },
        { ...RECEPTION, address: null },
      ]),
    );
    expect(screen.getByRole("heading", { name: "Still to fill in" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Add .* for Ceremony$/ })).toBeNull();
    for (const gap of ["address", "dress code", "photo", "end time"]) {
      expect(screen.getByRole("button", { name: `Add ${gap} for Reception` })).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: "Add address for Reception" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Address")));
    expect(value("Name")).toBe("Reception");
  });

  it("says when every detail is in", async () => {
    await openEvents(
      createEventServer([
        { ...CEREMONY, dressCodeDescription: "Black tie", imageUrl: "/api/photos/c" },
      ]),
    );
    expect(screen.getByRole("heading", { name: "Every detail is in" })).toBeVisible();
  });

  it("opens the form at the photo from the card with none", async () => {
    await openEvents(createEventServer());
    fireEvent.click(screen.getByRole("button", { name: "Add a photo for Reception" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Event photo")));
  });
});

describe("a viewer reads", () => {
  it("every event and its details, with no control that writes and no request for the changes", async () => {
    const server = createEventServer([
      { ...CEREMONY, gettingThere: "Park on Sample Lane." },
      RECEPTION,
    ]);
    await openEvents(server, { canEdit: false, canManage: false });
    expect(listed()).toEqual(["Ceremony", "Reception"]);
    fireEvent.click(cardButton("Ceremony"), { detail: 1 });
    expect(await screen.findByText("Park on Sample Lane.")).toBeVisible();
    for (const name of [
      "Add event",
      "Spreadsheet",
      "Save",
      "Delete",
      "Cancel",
      /photo/i,
      /^Add /,
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Still to fill in")).toBeNull();
    expect(server.calls.map(({ path }) => path)).toEqual(["/events"]);
  });

  it("is told who adds the events when there are none", async () => {
    await openEvents(createEventServer([]), { canEdit: false, canManage: false });
    expect(await screen.findByText("No events yet")).toBeVisible();
    expect(screen.getByText(/owners and editors/)).toBeVisible();
  });

  it("is told when the events cannot be read", async () => {
    const server = createEventServer();
    server.on.events = () => json({}, 500);
    drawEvents(server, { canEdit: false, canManage: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your events");
  });

  it("does NOT re-fetch the events on a second visit (remount, same wedding)", async () => {
    const server = createEventServer();
    const first = await openEvents(server, { canEdit: false });
    first.unmount();
    await openEvents(server, { canEdit: false });
    expect(server.sentTo("/events")).toHaveLength(1);
  });

  it("DOES fetch again when the selected wedding changes", async () => {
    const server = createEventServer();
    const first = await openEvents(server, { canEdit: false });
    first.unmount();
    await openEvents(server, { canEdit: false, weddingId: "wed_other" });
    expect(authFetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/wed_a\/events$/),
      expect.stringMatching(/\/wed_other\/events$/),
    ]);
  });

  it("DOES re-fetch after an import apply invalidates the wedding's events", async () => {
    const server = createEventServer([CEREMONY]);
    const first = await openEvents(server, { canEdit: false });
    first.unmount();
    server.coHost((rows) => [...rows, RECEPTION]);
    invalidateEvents(WEDDING);
    await openEvents(server, { canEdit: false });
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
  });

  it("follows events another view reads", async () => {
    await openEvents(createEventServer([CEREMONY]), { canEdit: false });
    setCachedEvents(WEDDING, [CEREMONY, RECEPTION]);
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
  });
});

describe("the spreadsheet view", () => {
  async function openSheet(
    server = createEventServer(),
    props: Parameters<typeof openEvents>[1] = {},
  ) {
    await openEvents(server, props);
    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet" }));
    expect(await screen.findByTestId("import")).toHaveTextContent("events");
    return server;
  }

  it("opens the import for owners and editors, and comes back to the list with focus on its button", async () => {
    await openSheet(createEventServer(), { canManage: false });
    expect(listed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Back to events" }));
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Spreadsheet" }));
  });

  it("downloads the server-built events CSV with a slug-based filename", async () => {
    const server = createEventServer();
    await openSheet(server);
    authFetchMock.mockResolvedValueOnce(
      new Response("Event Name,Slug", { status: 200, headers: { "Content-Type": "text/csv" } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Download events CSV" }));
    await waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1));
    expect(downloadBlobMock.mock.calls[0]![0]).toBe("cire-events-the-day.csv");
    expect(String(authFetchMock.mock.calls.at(-1)![0])).toMatch(/\/wed_a\/events\.csv$/);
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("surfaces an error toast when the export fails", async () => {
    await openSheet();
    authFetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    fireEvent.click(screen.getByRole("button", { name: "Download events CSV" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(downloadBlobMock).not.toHaveBeenCalled();
  });

  it("offers the download to an owner only: the events CSV is owner-only", async () => {
    await openSheet(createEventServer(), { canManage: false });
    expect(screen.queryByRole("button", { name: /Download events/ })).toBeNull();
  });

  it("offers an owner no events download while the wedding has no events", async () => {
    await openSheet(createEventServer([]));
    expect(screen.queryByRole("button", { name: /Download events/ })).toBeNull();
  });
});
