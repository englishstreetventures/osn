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

import { confirmNavigation } from "../../src/lib/unsaved-guard";
import {
  choosePhoto,
  drawEvents,
  formGone,
  openEvents,
  openForm,
  openNewForm,
  pickDay,
  pressDelete,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import { createEventServer, heldBack, json } from "../test-support/event-server";
import { redirectSpy, toastError } from "../test-support/mocks";

type EventServer = ReturnType<typeof createEventServer>;

const confirm = vi.fn((_question?: string) => true);

beforeEach(() => {
  confirm.mockReset().mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  resetEventPage();
  vi.unstubAllGlobals();
});

const RELOAD = { name: "Reload and keep my edits" };

async function saveAddress(server: EventServer) {
  await openEvents(server);
  await openForm("Ceremony");
  type("Address", "12 Chapel Street");
  pressSave();
}

async function confirmDelete() {
  const question = await screen.findByRole("dialog", { name: "Delete Reception?" });
  fireEvent.click(within(question).getByRole("button", { name: "Delete event" }));
}

describe("a host sent to sign in", () => {
  it("is one whose session ended before the events were read", async () => {
    const server = createEventServer();
    server.on.events = () => Promise.reject(new Error("AuthExpiredError"));
    drawEvents(server);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByText(/Couldn't load your events/)).toBeNull();
  });

  it("is not one whose events could not be read again after a save", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.on.events = () => json({}, 500);
    pressSave();
    await screen.findByText(/^Saved, but /);
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("is not one whose photo was refused, who is told once, in the form", async () => {
    const server = createEventServer();
    server.on.photo = () => json({ error: "The photo is over 10 MB." }, 413);
    await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await screen.findByText(/The photo is not saved/);
    expect(redirectSpy).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe("a no to the question about a loss", () => {
  it("is no error, and leaves the form to be saved again", async () => {
    const server = createEventServer();
    server.state.preview = { loses: true, warnings: ["The dress code of Ceremony goes."] };
    await saveAddress(server);
    const question = await screen.findByRole("dialog", { name: "Save Ceremony?" });
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await screen.findByRole("button", { name: "Save" });
    expect(screen.queryByText(/Couldn't save/)).toBeNull();
    server.state.preview = {};
    pressSave();
    await formGone();
    expect(server.applies()).toHaveLength(1);
  });
});

describe("the reload that keeps what was typed", () => {
  it("is not offered for a failure it would not mend", async () => {
    const server = createEventServer();
    server.on.preview = () => json({}, 500);
    await saveAddress(server);
    await screen.findByText("Couldn't save Ceremony. Try again.");
    expect(screen.queryByRole("button", RELOAD)).toBeNull();
  });

  it("is offered as soon as someone else's change is seen under the typing", async () => {
    const server = createEventServer();
    (await openEvents(server)).unmount();
    server.coHost((rows) => rows.map((row) => ({ ...row, venueName: "Their venue" })));
    const { wait, release } = heldBack<Response | undefined>();
    server.on.head = () => wait as Promise<Response>;
    drawEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    flush();
    await waitFor(() => expect(server.sentTo("/changes/head").length).toBeGreaterThan(1));
    release(undefined);
    fireEvent.click(await screen.findByRole("button", RELOAD));
    await waitFor(() => expect(screen.getByLabelText("Venue")).toHaveValue("Their venue"));
    expect(screen.getByLabelText("Address")).toHaveValue("12 Chapel Street");
    expect(server.previews()).toEqual([]);
  });
});

describe("a delete that was refused", () => {
  it("is forgotten by the next try, and by a save after it", async () => {
    const server = createEventServer();
    server.on.preview = () => json({ error: "Not today." }, 422);
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await screen.findByText("Not today.");

    const again = heldBack<Response | undefined>();
    server.on.preview = () => again.wait as Promise<Response>;
    pressDelete();
    await screen.findByRole("button", { name: "Deleting…" });
    expect(screen.queryByText("Not today.")).toBeNull();
    server.on.preview = undefined;
    again.release(undefined);
    server.on.apply = () => json({ error: "Not now." }, 422);
    await confirmDelete();
    await screen.findByText("Not now.");

    const save = heldBack<Response | undefined>();
    server.on.apply = () => save.wait as Promise<Response>;
    type("Address", "The Old Grounds");
    pressSave();
    await waitFor(() => expect(server.applies()).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeVisible();
    flush();
    confirmNavigation();
    expect(confirm).toHaveBeenLastCalledWith("Reception is still being saved. Leave anyway?");
    save.release(undefined);
  });
});

describe("a new event stored with no id given back", () => {
  it("is told on the page alone when the host stayed", async () => {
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
    expect(await screen.findByText(/Mehndi is saved, but its photo is not/)).toBeVisible();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("is said to lack its photo where the events could not be read again either", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    choosePhoto();
    server.on.apply = () => json({ summary: { changeId: "chg" }, revision: "rev_1" });
    server.on.events = () => json({}, 500);
    pressSave();
    expect(await screen.findByText(/^Saved without its photo, but /)).toBeVisible();
  });
});
