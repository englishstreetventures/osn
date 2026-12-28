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

import { setCachedEvents } from "../../src/lib/events-store";
import {
  choosePhoto,
  drawEvents,
  eventsRead,
  formGone,
  listed,
  openEvents,
  openForm,
  openNewForm,
  pressDelete,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import {
  CEREMONY,
  createEventServer,
  eventRow,
  heldBack,
  json,
  WEDDING,
} from "../test-support/event-server";

const confirm = vi.fn((_question?: string) => true);

beforeEach(() => {
  confirm.mockReset();
  confirm.mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  resetEventPage();
  vi.unstubAllGlobals();
});

const said = (words: string | RegExp) => screen.findByText(words, { exact: false });
const cancel = async () => {
  await screen.findByRole("button", { name: "Save" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
};
const alerts = () => screen.queryAllByRole("alert");
const answered = (value: Promise<void>) => value.then(() => undefined as never);

describe("a refusal goes with the form it was about", () => {
  it("of a photo, when the photo is let go and the details are stored", async () => {
    const server = createEventServer();
    server.on.photo = () => json({}, 500);
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    choosePhoto();
    pressSave();
    await said("The details are saved, but the photo is not.");
    await cancel();
    await formGone();
    expect(confirm).toHaveBeenCalledTimes(1);
    await openForm("Reception");
    expect(alerts()).toEqual([]);
  });

  it("of a delete, when nothing was typed", async () => {
    const server = createEventServer();
    server.on.preview = () => json({}, 500);
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await said("Couldn't delete Reception. Try again.");
    await cancel();
    await formGone();
    expect(confirm).not.toHaveBeenCalled();
    await openForm("Ceremony");
    expect(alerts()).toEqual([]);
  });

  it("when the event it was about is deleted elsewhere", async () => {
    const server = createEventServer();
    server.on.preview = () => json({}, 500);
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await said("Couldn't delete Reception. Try again.");
    setCachedEvents(WEDDING, [CEREMONY]);
    await said("Someone else deleted Reception.");
    await openForm("Ceremony");
    expect(alerts()).toEqual([]);
  });
});

describe("an event deleted elsewhere while it was typed in", () => {
  it("is said to have taken the typing with it, and leaves no note for the next form", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    server.coHost(([ceremony]) => [ceremony!]);
    pressSave();
    fireEvent.click(await screen.findByRole("button", { name: "Reload and keep my edits" }));
    await said("Someone else deleted Reception. Your changes to it were not kept.");
    await openForm("Ceremony");
    expect(alerts()).toEqual([]);
  });
});

describe("a new event nothing was typed in", () => {
  it("is let go with no question after a co-host's event renumbers it", async () => {
    const server = createEventServer();
    const first = await openEvents(server);
    first.unmount();
    server.coHost((events) => [
      ...events,
      eventRow({ id: "evt_3", name: "Brunch", sortOrder: 2, startAt: "2026-11-15T10:00:00+11:00" }),
    ]);
    const { wait, release } = heldBack();
    server.on.head = () => answered(wait);
    drawEvents(server);
    await openNewForm();
    flush();
    release();
    await waitFor(() => expect(listed()).toEqual(["Ceremony", "Reception", "Brunch"]));
    await eventsRead(server);
    flush();
    await cancel();
    await formGone();
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("Cancel after someone else's change was refused over", () => {
  async function refusedThenCancelled(server: ReturnType<typeof createEventServer>) {
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.coHost(([ceremony, reception]) => [ceremony!, { ...reception!, address: "The Barn" }]);
    pressSave();
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    server.calls.length = 0;
    await cancel();
    await formGone();
  }

  it("reads the events again, so the next save goes through the first time", async () => {
    const server = createEventServer();
    await refusedThenCancelled(server);
    await waitFor(() =>
      expect(server.calls.map(({ path }) => path)).toEqual(["/changes/head", "/events"]),
    );
    await openForm("Reception");
    await waitFor(() => expect(screen.getByLabelText("Address")).toHaveValue("The Barn"));
    type("Address", "The Old Barn");
    pressSave();
    await formGone();
    expect(server.previews()).toHaveLength(1);
    expect(server.state.events.map(({ address }) => address)).toEqual([
      "St Mary's",
      "The Old Barn",
    ]);
  });

  it("holds a save made before they are in, and keeps what was typed", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.coHost((events) => events);
    pressSave();
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    const { wait, release } = heldBack();
    server.on.events = () => answered(wait);
    server.calls.length = 0;
    await cancel();
    await openForm("Reception");
    type("Address", "The Old Barn");
    pressSave();
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(1));
    expect(server.previews()).toEqual([]);
    server.on.events = undefined;
    release();
    await formGone();
    expect(server.previews().map(({ baseRevision }) => baseRevision)).toEqual(["rev_2"]);
    expect(server.state.events[1]).toMatchObject({ address: "The Old Barn" });
  });

  it("stores nothing for an event they no longer hold, and says it went", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.coHost(([ceremony]) => [ceremony!]);
    pressSave();
    await screen.findByRole("button", { name: "Reload and keep my edits" });
    const { wait, release } = heldBack();
    server.on.events = () => answered(wait);
    server.calls.length = 0;
    await cancel();
    await openForm("Reception");
    type("Address", "The Old Barn");
    pressSave();
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(1));
    release();
    await said("Someone else deleted Reception. Your changes to it were not kept.");
    await openForm("Ceremony");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(server.previews()).toEqual([]);
    expect(screen.queryByText("Reception saved")).toBeNull();
  });
});

describe("a delete", () => {
  it("is asked about once, however often it is pressed", async () => {
    const server = createEventServer();
    const { wait, release } = heldBack();
    server.on.preview = () => answered(wait);
    await openEvents(server);
    await openForm("Reception");
    const button = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(button);
    fireEvent.click(button);
    release();
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Delete Reception?" })).getByRole("button", {
        name: "Delete event",
      }),
    );
    await formGone();
    expect(server.previews()).toHaveLength(1);
    expect(screen.queryByText(/Someone else deleted/)).toBeNull();
    expect(listed()).toEqual(["Ceremony"]);
  });
});
