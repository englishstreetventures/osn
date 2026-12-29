import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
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

import { __resetChangeBasis } from "../../src/lib/change-basis";
import { onEventTimesChanged } from "../../src/lib/event-times-changed";
import { ensureEvents, invalidateEvents } from "../../src/lib/events-store";
import {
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
import { CEREMONY, createEventServer, heldBack, json, WEDDING } from "../test-support/event-server";
import { authFetchMock, redirectSpy } from "../test-support/mocks";
import { renderOrganiserPage } from "../test-support/organiser-page";

type EventServer = ReturnType<typeof createEventServer>;

const pathsOf = (server: EventServer) => server.calls.map(({ path }) => path);

const heard = vi.fn();
let stop = () => {};
beforeEach(() => {
  heard.mockReset();
  stop = onEventTimesChanged(heard);
});

afterEach(() => {
  stop();
  cleanup();
  resetEventPage();
  __resetChangeBasis();
});

const sharedRead = (server: EventServer) =>
  ensureEvents(WEDDING, (url, init) => server.authFetch(String(url), init));

describe("opened beside the shell's read of the events", () => {
  it("takes that read's rows, and the head they came with, and sends nothing", async () => {
    const server = createEventServer();
    server.state.namesHead = true;
    drawEvents(server);
    await sharedRead(server);
    await eventsRead(server);
    expect(listed()).toEqual(["Ceremony", "Reception"]);
    expect(pathsOf(server)).toEqual(["/events"]);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await formGone();
    expect(server.previews()).toMatchObject([{ baseRevision: "rev_1" }]);
    expect(pathsOf(server).slice(0, 2)).toEqual(["/events", "/changes/preview"]);
  });

  it("reads the head and the rows itself where that answer named no head", async () => {
    const server = createEventServer();
    drawEvents(server);
    await sharedRead(server);
    await eventsRead(server);
    expect(pathsOf(server)).toEqual(["/events", "/changes/head", "/events"]);
  });

  it("reads them itself where that read was dropped for being out of date", async () => {
    const server = createEventServer();
    server.state.namesHead = true;
    const { wait, release } = heldBack();
    server.on.events = () => wait.then(() => json([CEREMONY]));
    drawEvents(server);
    const shared = sharedRead(server);
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(1));
    await Promise.resolve();
    server.on.events = undefined;
    invalidateEvents(WEDDING);
    release();
    await shared;
    await eventsRead(server);
    expect(listed()).toEqual(["Ceremony", "Reception"]);
  });

  it("says the events could not be loaded where that read fails, and asks no more", async () => {
    const server = createEventServer();
    server.on.events = () => json({ error: "Internal error" }, 500);
    drawEvents(server);
    await expect(sharedRead(server)).rejects.toThrow("/events 500");
    expect(await screen.findByText(/Couldn't load your events/)).toBeVisible();
    expect(pathsOf(server)).toEqual(["/events"]);
    expect(redirectSpy).not.toHaveBeenCalled();
  });
});

describe("opened on events already here", () => {
  it("checks the head once drawn, unless they were read for this visit", async () => {
    const server = createEventServer();
    server.state.namesHead = true;
    await sharedRead(server);
    drawEvents(server, { justRead: () => true }).unmount();
    const { wait, release } = heldBack();
    server.on.preview = () => wait.then(() => undefined as never);
    drawEvents(server, { justRead: () => true });
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    expect(server.sentTo("/changes/head")).toEqual([]);
    release();
    await formGone();
    cleanup();
    server.calls.length = 0;
    drawEvents(server, { justRead: () => false });
    await waitFor(() => expect(pathsOf(server)).toEqual(["/changes/head"]));
  });
});

describe("rows read while another read overtook theirs", () => {
  it("are not taken for the newer head's, so a co-host's change still stops the save", async () => {
    const server = createEventServer();
    const first = await openEvents(server);
    first.unmount();
    server.coHost((rows) => rows.map((row) => ({ ...row, venueName: "Their venue" })));

    const overtaken = heldBack<Response>();
    server.on.events = () => overtaken.wait;
    server.calls.length = 0;
    drawEvents(server);
    await waitFor(() => expect(pathsOf(server)).toEqual(["/changes/head", "/events"]));
    invalidateEvents(WEDDING);
    server.on.events = undefined;
    overtaken.release(json([]));

    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    expect(server.previews()).toMatchObject([{ baseRevision: "rev_1" }]);
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    expect(server.applies()).toEqual([]);
  });
});

describe("the whole page", () => {
  const openPortal = (server: EventServer, module: "events" | "overview") => {
    authFetchMock.mockImplementation((url: string, init?: RequestInit) =>
      String(url).endsWith("/rsvps")
        ? Promise.resolve(json({ events: [] }))
        : server.authFetch(String(url), init),
    );
    return renderOrganiserPage({ module, sub: module === "events" ? "index" : "", tier: "ivory" });
  };
  const eventReads = (server: EventServer) =>
    pathsOf(server).filter((path) => path === "/events" || path === "/changes/head");

  it("sends one request for a cold open of the events, and one check from another page", async () => {
    const server = createEventServer();
    server.state.namesHead = true;
    openPortal(server, "events");
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]), { timeout: 5000 });
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    expect(eventReads(server)).toEqual(["/events"]);
    await formGone();
    cleanup();

    server.calls.length = 0;
    const page = openPortal(server, "overview");
    page.setSub("index");
    page.setModule("events");
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception"]));
    await waitFor(() => expect(eventReads(server)).toEqual(["/changes/head"]));
  });
});

describe("the head the rows came with", () => {
  it("wins over the one a save's own answer named, where a co-host saved in between", async () => {
    const server = createEventServer();
    server.state.namesHead = true;
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.on.events = () => {
      server.on.events = undefined;
      server.coHost(([first, ...rest]) => [{ ...first!, name: "Wedding ceremony" }, ...rest]);
      return undefined;
    };
    pressSave();
    await formGone();
    await eventsRead(server);
    expect(listed()).toEqual(["Wedding ceremony", "Reception"]);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    pressSave();
    await formGone();
    expect(server.previews()[1]).toMatchObject({ baseRevision: "rev_3" });
  });

  it("is still the events' after a photo is stored, so the next open reads nothing again", async () => {
    const server = createEventServer();
    const first = await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await waitFor(() => expect(server.photos()).toHaveLength(1));
    await formGone();
    await eventsRead(server);
    first.unmount();
    server.calls.length = 0;
    drawEvents(server);
    expect(listed()).toEqual(["Ceremony", "Reception"]);
    await waitFor(() => expect(pathsOf(server)).toEqual(["/changes/head"]));
  });
});

describe("what a stored change tells the portal", () => {
  it("nothing of times, for a save that changes only words", async () => {
    await openEvents(createEventServer());
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    pressSave();
    await formGone();
    expect(heard).not.toHaveBeenCalled();
  });

  it.each([
    ["a day moved", () => pickDay(/^Date/, /12 November 2026/)],
    ["a start moved", async () => type(/^Starts/, "14:00")],
    ["an end moved", async () => type(/^Ends/, "18:30")],
  ])("that the times changed, for %s", async (_what, change) => {
    await openEvents(createEventServer());
    await openForm("Ceremony");
    await change();
    pressSave();
    await formGone();
    expect(heard.mock.calls).toEqual([[WEDDING]]);
  });

  it.each([
    ["whose start cannot be read", { startAt: "2026-11-14 late" }, 1],
    ["whose end cannot be read", { endAt: "2026-11-14 late" }, 1],
    ["with a date", {}, 0],
  ])("a new name for an event %s", async (_which, times, told) => {
    await openEvents(createEventServer([{ ...CEREMONY, ...times }]));
    await openForm("Ceremony");
    type("Name", "Nikah");
    pressSave();
    await formGone();
    expect(heard).toHaveBeenCalledTimes(told);
  });

  it("that the times changed, for an event added and one deleted", async () => {
    await openEvents(createEventServer());
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    pressSave();
    await formGone();
    expect(heard).toHaveBeenCalledTimes(1);
    await openForm("Reception");
    pressDelete();
    fireEvent.click(await screen.findByRole("button", { name: "Delete event" }));
    await waitFor(() => expect(listed()).not.toContain("Reception"));
    flush();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
