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
  cardButton,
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
import { CEREMONY, createEventServer, heldBack, json } from "../test-support/event-server";
import { toastError, toastSuccess } from "../test-support/mocks";

type EventServer = ReturnType<typeof createEventServer>;

const confirm = vi.fn((_question?: string) => true);
const asked = () => confirm.mock.calls.map(([question]) => question);

beforeEach(() => {
  confirm.mockReset().mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  resetEventPage();
  vi.unstubAllGlobals();
});

const LOSE_IT = "You have unsaved changes to Ceremony. Leave without saving them?";
const SAVING = "Ceremony is still being saved. Leave anyway?";

async function comeBack(server: EventServer) {
  const heads = server.sentTo("/changes/head").length;
  drawEvents(server);
  await waitFor(() => expect(server.sentTo("/changes/head").length).toBeGreaterThan(heads));
}

function hold(server: EventServer, step: "preview" | "apply" | "events" | "photo") {
  const { wait, release } = heldBack<Response | undefined>();
  server.on[step] = () => wait as Promise<Response>;
  return (answer?: Response) => {
    server.on[step] = undefined;
    release(answer);
  };
}

async function saving(server: EventServer, also?: () => void) {
  const page = await openEvents(server);
  await openForm("Ceremony");
  type("Address", "12 Chapel Street");
  also?.();
  pressSave();
  return page;
}

function leave(page: { unmount: () => void }) {
  flush();
  expect(confirmNavigation()).toBe(true);
  page.unmount();
}

const untouched = (server: EventServer) => {
  expect(server.applies()).toEqual([]);
  expect(server.state.events[0]!.address).toBe("St Mary's");
};

describe("left before the check of a save has answered", () => {
  it("stores nothing, as the question said, and says no more", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    const page = await saving(server);
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual([LOSE_IT]);
    answer();
    await comeBack(server);
    untouched(server);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("stores nothing from the moment of the yes, while the next page is still on its way", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    await saving(server);
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    flush();
    expect(confirmNavigation()).toBe(true);
    answer();
    await screen.findByRole("button", { name: "Save" });
    untouched(server);
    expect(asked()).toEqual([LOSE_IT]);
  });

  it("saves as usual when the host stays, and again after a yes that led nowhere", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    await saving(server);
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    flush();
    expect(confirmNavigation()).toBe(true);
    answer();
    await screen.findByRole("button", { name: "Save" });
    const second = hold(server, "preview");
    pressSave();
    await waitFor(() => expect(server.previews()).toHaveLength(2));
    confirm.mockReturnValue(false);
    expect(confirmNavigation()).toBe(false);
    second();
    await formGone();
    expect(server.state.events[0]!.address).toBe("12 Chapel Street");
  });

  it("asks nothing about what it would lose", async () => {
    const server = createEventServer();
    server.state.preview = { loses: true, warnings: ["The dress code of Ceremony goes."] };
    const answer = hold(server, "preview");
    const page = await saving(server);
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    leave(page);
    answer();
    await comeBack(server);
    expect(screen.queryByRole("dialog")).toBeNull();
    untouched(server);
  });

  it("says nothing of a refusal of what the host gave up", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    const page = await saving(server);
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    leave(page);
    answer(json({ error: "The address is too long." }, 422));
    await comeBack(server);
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ["is answered", undefined],
    ["is refused", json({ error: "The address is too long." }, 422)],
  ])(
    "by the browser's Back, which asks nothing, tells the host it is not saved when it %s",
    async (_how, reply) => {
      const server = createEventServer();
      const answer = hold(server, "preview");
      const page = await saving(server);
      await waitFor(() => expect(server.previews()).toHaveLength(1));
      page.unmount();
      answer(reply);
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(toastError).toHaveBeenCalledWith(
        "Ceremony was not saved, because you left the page first. Try again on the Events page.",
      );
      untouched(server);
    },
  );

  it("stores nothing with a photo held, and does not send the photo", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    const page = await saving(server, () => choosePhoto());
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    leave(page);
    answer();
    await comeBack(server);
    untouched(server);
    expect(server.photos()).toEqual([]);
  });
});

describe("left while the question about a loss is open", () => {
  it("stores nothing", async () => {
    const server = createEventServer();
    server.state.preview = { loses: true, warnings: ["The dress code of Ceremony goes."] };
    const page = await saving(server);
    await screen.findByRole("dialog", { name: "Save Ceremony?" });
    leave(page);
    expect(asked()).toEqual([LOSE_IT]);
    await comeBack(server);
    untouched(server);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("stores nothing for a Save pressed in it after the yes", async () => {
    const server = createEventServer();
    server.state.preview = { loses: true, warnings: ["The dress code of Ceremony goes."] };
    await saving(server);
    const dialog = await screen.findByRole("dialog", { name: "Save Ceremony?" });
    flush();
    expect(confirmNavigation()).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    untouched(server);
  });
});

describe("left once the change is sent", () => {
  it("is asked about as a save under way, which goes through without a word", async () => {
    const server = createEventServer();
    const answer = hold(server, "apply");
    const page = await saving(server);
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual([SAVING]);
    answer();
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(2));
    await comeBack(server);
    expect(server.state.events[0]!.address).toBe("12 Chapel Street");
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it.each([
    [{ reason: "head_moved", error: "State changed" }, "Someone else changed the events first. "],
    [{ reason: "change_in_progress", error: "Busy" }, "Another save was going through. "],
    [{ reason: "preview_expired", error: "expired" }, "That took too long. "],
    [{ error: "This wedding has too many events." }, "This wedding has too many events. "],
    [{ error: "This wedding has too many events" }, "This wedding has too many events. "],
    [{}, ""],
    [
      { error: "Too many requests" },
      "There were too many changes at once, so wait a minute. ",
      429,
    ],
  ])("tells of a refusal %j wherever the host is now", async (body, why, status = 409) => {
    const server = createEventServer();
    const answer = hold(server, "apply");
    const page = await saving(server);
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    leave(page);
    answer(json(body, status));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        `Ceremony was not saved. ${why}Try again on the Events page.`,
      ),
    );
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the server fails", () => json({ error: "D1_ERROR" }, 500)],
    ["no answer comes", () => Promise.reject(new Error("offline"))],
  ])("does not claim it is unsaved when %s", async (_how, reply) => {
    const server = createEventServer();
    const { wait, release } = heldBack();
    server.on.apply = () => wait.then(reply);
    const page = await saving(server);
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    leave(page);
    release();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Ceremony may not have been saved. Check it on the Events page.",
      ),
    );
  });

  it("still tells the form, and raises no toast, when the host stays", async () => {
    const server = createEventServer();
    const answer = hold(server, "apply");
    await saving(server);
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    confirm.mockReturnValue(false);
    flush();
    expect(confirmNavigation()).toBe(false);
    expect(asked()).toEqual([SAVING]);
    answer(json({ error: "This wedding has too many events." }, 409));
    await screen.findByText("This wedding has too many events.");
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe("left between the details and the photo", () => {
  it("still sends the photo, as the question said", async () => {
    const server = createEventServer();
    const page = await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    choosePhoto();
    const answer = hold(server, "events");
    pressSave();
    await waitFor(() => expect(server.sentTo("/events")).toHaveLength(2));
    leave(page);
    expect(asked()).toEqual([SAVING]);
    answer();
    await waitFor(() => expect(server.photos()).toHaveLength(1));
    expect(server.state.events[0]!.address).toBe("12 Chapel Street");
  });

  it.each([
    [
      "refused, with the reason",
      () => json({ error: "The photo is over 10 MB." }, 413),
      "Ceremony is saved, but its photo is not (The photo is over 10 MB). Open it to add the photo again.",
    ],
    [
      "refused with none",
      () => json({}, 413),
      "Ceremony is saved, but its photo is not. Open it to add the photo again.",
    ],
    [
      "lost",
      () => json({ error: "R2_ERROR" }, 500),
      "Ceremony is saved, but its photo may not be. Check it on the Events page.",
    ],
  ])("tells of a photo %s", async (_how, reply, words) => {
    const server = createEventServer();
    const answer = hold(server, "photo");
    const page = await saving(server, () => choosePhoto());
    await waitFor(() => expect(server.photos()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual([SAVING]);
    answer(reply());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(words));
  });

  it("tells of a photo that could not be taken off, in words of its own", async () => {
    const server = createEventServer([{ ...CEREMONY, imageUrl: "/api/photos/evt_1" }]);
    const answer = hold(server, "photo");
    const page = await openEvents(server);
    await openForm("Ceremony");
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    pressSave();
    await waitFor(() => expect(server.photos()).toHaveLength(1));
    leave(page);
    answer(json({}, 409));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "The photo of Ceremony is not saved. Open it to try again.",
      ),
    );
  });

  it("names a new event by its own name, and tells of a photo that had nowhere to go", async () => {
    const server = createEventServer();
    const page = await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    type(/^Starts/, "16:00");
    choosePhoto();
    const answer = hold(server, "apply");
    pressSave();
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual(["Mehndi is still being saved. Leave anyway?"]);
    answer(json({ summary: { changeId: "chg" }, revision: "rev_1" }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Mehndi is saved, but its photo is not. Open it to add the photo again.",
      ),
    );
    expect(server.photos()).toEqual([]);
  });
});

describe("left while a photo alone is on its way", () => {
  it.each([
    [
      "refused",
      () => json({ error: "The photo is over 10 MB." }, 413),
      "The photo of Ceremony is not saved (The photo is over 10 MB). Open it to add the photo again.",
    ],
    [
      "lost",
      () => json({ error: "R2_ERROR" }, 500),
      "The photo of Ceremony may not have been saved. Check it on the Events page.",
    ],
  ])("is asked about as a save under way, and tells of one %s", async (_how, reply, words) => {
    const server = createEventServer();
    const answer = hold(server, "photo");
    const page = await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await waitFor(() => expect(server.photos()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual([SAVING]);
    answer(reply());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(words));
  });
});

describe("left during a delete", () => {
  const confirmDelete = async () =>
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Delete Reception?" })).getByRole("button", {
        name: "Delete event",
      }),
    );

  it("before it is confirmed deletes nothing, and says nothing", async () => {
    const server = createEventServer();
    const answer = hold(server, "preview");
    const page = await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await waitFor(() => expect(server.previews()).toHaveLength(1));
    page.unmount();
    answer();
    await comeBack(server);
    expect(server.applies()).toEqual([]);
    expect(toastError).not.toHaveBeenCalled();
    expect(cardButton("Reception")).toBeVisible();
  });

  it("once it is sent is asked about as one, and tells of a refusal", async () => {
    const server = createEventServer();
    const answer = hold(server, "apply");
    const page = await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    pressDelete();
    await confirmDelete();
    await waitFor(() => expect(server.applies()).toHaveLength(1));
    leave(page);
    expect(asked()).toEqual(["Reception is still being deleted. Leave anyway?"]);
    answer(json({ reason: "head_moved" }, 409));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Reception was not deleted. Someone else changed the events first. Try again on the Events page.",
      ),
    );
  });
});

describe("the event's name in the question", () => {
  it("is one short line, whatever a co-host or a sheet stored", async () => {
    const name = `Leave?\n\n\u202E${"a".repeat(300)}`;
    await openEvents(createEventServer([{ ...CEREMONY, name }]));
    fireEvent.click(document.querySelector<HTMLElement>("li [data-pick]")!, { detail: 1 });
    await screen.findByLabelText("Address");
    type("Address", "12 Chapel Street");
    flush();
    confirmNavigation();
    expect(asked()).toEqual([
      `You have unsaved changes to Leave? ${"a".repeat(72)}…. Leave without saving them?`,
    ]);
  });
});
