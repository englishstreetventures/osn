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

const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };
const cropRefused = vi.hoisted(() => vi.fn());
vi.mock("../../src/components/ImageCropModal", () => ({
  default: (props: {
    onSave: (crop: typeof CROP) => Promise<unknown>;
    onReset: () => Promise<unknown>;
  }) => (
    <div>
      <button type="button" onClick={() => props.onSave(CROP).catch(cropRefused)}>
        Save crop
      </button>
      <button type="button" onClick={() => props.onReset().catch(cropRefused)}>
        Whole photo
      </button>
    </div>
  ),
}));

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
} from "../test-support/event-server";
import { redirectSpy } from "../test-support/mocks";

const saying = (words: string | RegExp) =>
  waitFor(() => {
    const said = screen.getAllByRole("alert").find((el) => {
      const text = el.textContent ?? "";
      return typeof words === "string" ? text.includes(words) : words.test(text);
    });
    if (!said) throw new Error(`no alert says ${words}`);
    return said;
  });

const saveAgain = async () => fireEvent.click(await screen.findByRole("button", { name: "Save" }));

const confirmDelete = async (name: string) =>
  fireEvent.click(
    within(await screen.findByRole("dialog", { name })).getByRole("button", {
      name: "Delete event",
    }),
  );

const objectUrls = { made: [] as string[], let: [] as string[] };

beforeEach(() => {
  objectUrls.made = [];
  objectUrls.let = [];
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => {
        const url = `blob:photo-${objectUrls.made.length}`;
        objectUrls.made.push(url);
        return url;
      };
      static override revokeObjectURL = (url: string) => {
        objectUrls.let.push(url);
      };
    },
  );
});

afterEach(() => {
  cleanup();
  resetEventPage();
  cropRefused.mockReset();
  vi.unstubAllGlobals();
});

async function saveAddress(server: ReturnType<typeof createEventServer>) {
  await openEvents(server);
  await openForm("Ceremony");
  type("Address", "12 Chapel Street");
  pressSave();
}

async function fillNewEvent() {
  await openNewForm();
  type("Name", "Mehndi");
  await pickDay(/^Date/, /^.*15.*$/);
  type(/^Starts/, "16:00");
}

describe("the words of a refusal", () => {
  it.each(["preview", "apply"] as const)(
    "names the event where the server failed on %s, and keeps its own words out",
    async (step) => {
      const server = createEventServer();
      server.on[step] = () => json({ error: "D1_ERROR" }, 500);
      await saveAddress(server);
      expect(await saying("Couldn't save Ceremony. Try again.")).not.toHaveTextContent("D1_ERROR");
    },
  );

  it("gives the server's reason for a change it will not take, and lets it go on the next press", async () => {
    const server = createEventServer();
    server.on.preview = () => json({ error: "The address is too long." }, 422);
    await saveAddress(server);
    await saying("The address is too long.");
    const held = heldBack<Response | undefined>();
    server.on.preview = () => held.wait as Promise<Response>;
    await saveAgain();
    await waitFor(() => expect(screen.queryByText("The address is too long.")).toBeNull());
    held.release(undefined);
    await formGone();
  });

  it("asks for Delete again where a delete was refused", async () => {
    const server = createEventServer();
    server.on.apply = () => json({ error: "expired", reason: "preview_expired" }, 409);
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    await confirmDelete("Delete Reception?");
    await saying("Press Delete again");
    expect(listed()).toEqual(["Ceremony", "Reception"]);
    expect(screen.queryByRole("dialog")).toBeNull();

    server.on.apply = () => json({}, 500);
    pressDelete();
    await confirmDelete("Delete Reception?");
    await saying("Couldn't delete Reception. Try again.");
  });

  it("goes when the form is let go", async () => {
    const server = createEventServer();
    server.on.preview = () => json({ error: "The address is too long." }, 422);
    await saveAddress(server);
    await saying("The address is too long.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await formGone();
    await openForm("Reception");
    expect(screen.queryByText("The address is too long.")).toBeNull();
  });

  it("stays, with the reload still offered, when the events cannot be read again", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    server.coHost((events) => events);
    pressSave();
    const reload = await screen.findByRole("button", { name: "Reload and keep my edits" });
    server.on.events = () => json({}, 500);
    fireEvent.click(reload);
    await saying("Couldn't read the events again. Try once more.");
    expect(screen.getByLabelText("Address")).toHaveValue("12 Chapel Street");
    expect(redirectSpy).not.toHaveBeenCalled();

    server.on.events = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Reload and keep my edits" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull(),
    );
  });

  it.each(["preview", "apply"] as const)(
    "is a sign-in, not an error, when %s answers that the session ended",
    async (step) => {
      const server = createEventServer();
      server.on[step] = () => json({}, 401);
      await saveAddress(server);
      await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
      expect(screen.queryByText(/Couldn't save/)).toBeNull();
    },
  );
});

describe("what the buttons say while a change is out", () => {
  it("Saving, and then Deleting", async () => {
    const server = createEventServer();
    const held = heldBack<Response>();
    server.on.preview = () => held.wait;
    await saveAddress(server);
    await screen.findByRole("button", { name: "Saving…" });
    held.release(json({ error: "No." }, 422));
    await saying("No.");
    const second = heldBack<Response>();
    server.on.preview = () => second.wait;
    pressDelete();
    await screen.findByRole("button", { name: "Deleting…" });
    expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull();
    second.release(json({ error: "No." }, 422));
    await screen.findByRole("button", { name: "Delete" });
  });
});

describe("a photo the store refuses", () => {
  it("gives the reason, and none where the server failed", async () => {
    const server = createEventServer();
    server.on.photo = () => json({ error: "The photo is over 10 MB." }, 413);
    await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await saying("The photo is not saved (The photo is over 10 MB). Press Save to send it again.");
    expect(screen.queryByRole("button", { name: "Reload and keep my edits" })).toBeNull();
    server.on.photo = () => json({ error: "R2_ERROR" }, 500);
    await saveAgain();
    await saying("The photo is not saved. Press Save to send it again.");
  });

  it("goes to sign-in when the session ended", async () => {
    const server = createEventServer();
    server.on.photo = () => json({}, 401);
    await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("leaves a new event stored and open as itself, and sends the photo alone next", async () => {
    const server = createEventServer();
    server.on.photo = () => json({}, 500);
    await openEvents(server);
    await fillNewEvent();
    choosePhoto();
    pressSave();
    await saying("The details are saved, but the photo is not.");
    expect(listed()).toEqual(["Ceremony", "Reception", "Mehndi"]);
    await waitFor(() => expect(cardButton("Mehndi")).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByLabelText("Name")).toHaveValue("Mehndi");
    await screen.findByRole("button", { name: "Delete" });

    server.on.photo = undefined;
    await saveAgain();
    await formGone();
    expect(server.applies()).toHaveLength(1);
    expect(server.photos().map(({ path }) => path)).toEqual([
      "/events/evt_made_1/image",
      "/events/evt_made_1/image",
    ]);
  });

  it("is told of where the events cannot be read again either", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    type("Address", "12 Chapel Street");
    choosePhoto();
    server.on.photo = () => json({}, 500);
    server.on.events = () => json({}, 500);
    pressSave();
    expect(
      await saying("Saved without its photo, but your events could not be read again."),
    ).toBeVisible();
  });
});

describe("the events after a delete", () => {
  it("could not be read again, so the page says it is deleted and asks for a refresh", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Reception");
    server.on.events = () => json({}, 500);
    pressDelete();
    await confirmDelete("Delete Reception?");
    expect(
      await saying("Deleted, but your events could not be read again. Refresh to see them."),
    ).toBeVisible();
  });
});

describe("a chosen photo", () => {
  it("is shown from the file, and let go of when it is changed, dropped or left", async () => {
    const page = await openEvents(createEventServer());
    const form = await openForm("Ceremony");
    choosePhoto();
    expect(form.querySelector("img")).toHaveAttribute("src", "blob:photo-0");
    expect(screen.queryByRole("button", { name: "Crop photo" })).toBeNull();
    choosePhoto("other.png");
    expect(form.querySelector("img")).toHaveAttribute("src", "blob:photo-1");
    expect(objectUrls.let).toEqual(["blob:photo-0"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(form.querySelector("img")).toBeNull();
    expect(objectUrls.let).toEqual(["blob:photo-0", "blob:photo-1"]);
    choosePhoto();
    page.unmount();
    expect(objectUrls.let).toEqual(objectUrls.made);
  });

  it("taken off an event with none stored, leaves nothing to save", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Ceremony");
    choosePhoto();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    pressSave();
    await formGone();
    expect(server.photos()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});

describe("a crop", () => {
  const stored = { ...CEREMONY, imageUrl: "/api/photos/evt_1?v=a1" };
  const openCrop = async (server: ReturnType<typeof createEventServer>) => {
    await openEvents(server);
    await openForm("Ceremony");
    fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
    return screen.findByRole("button", { name: "Save crop" });
  };

  it("is stored at once, with no save, and moves the photo on the card", async () => {
    const server = createEventServer([stored, RECEPTION]);
    fireEvent.click(await openCrop(server));
    await waitFor(() =>
      expect(cardOf("Ceremony").querySelector("img")).toHaveStyle({
        "object-position": "35.0% 40.0%",
      }),
    );
    expect(server.sentTo("/events/evt_1/image/crop")).toEqual([
      { method: "PUT", path: "/events/evt_1/image/crop", body: { crop: CROP, imageVersion: "a1" } },
    ]);
    expect(server.previews()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Whole photo" }));
    await waitFor(() =>
      expect(cardOf("Ceremony").querySelector("img")!.style.objectPosition).toBe(""),
    );
    expect(cropRefused).not.toHaveBeenCalled();
  });

  it.each([
    ["the server's reason", { error: "The crop is too small." }, "The crop is too small."],
    ["words of its own", {}, "Couldn't save the crop. Try again."],
  ])("that is refused is given back with %s", async (_what, body, words) => {
    const server = createEventServer([stored, RECEPTION]);
    const save = await openCrop(server);
    server.on.crop = () => json(body, 422);
    fireEvent.click(save);
    await waitFor(() => expect(cropRefused).toHaveBeenCalledWith(new Error(words)));
    expect(cardOf("Ceremony").querySelector("img")!.style.objectPosition).toBe("");
  });

  it("goes to sign-in when the session ended", async () => {
    const server = createEventServer([stored, RECEPTION]);
    const save = await openCrop(server);
    server.on.crop = () => json({}, 401);
    fireEvent.click(save);
    await waitFor(() => expect(cropRefused).toHaveBeenCalled());
    expect(redirectSpy).toHaveBeenCalled();
  });
});

describe("what the page last said", () => {
  it("goes when the next event opens", async () => {
    await saveAddress(createEventServer());
    await formGone();
    expect(screen.getByRole("status")).toHaveTextContent("Ceremony saved");
    await openForm("Reception");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("of an event a co-host deleted, tells whether typing went with it", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openForm("Reception");
    type("Address", "The Old Grounds");
    server.coHost(([ceremony]) => [ceremony!]);
    pressSave();
    fireEvent.click(await screen.findByRole("button", { name: "Reload and keep my edits" }));
    await formGone();
    const notice = screen.getByText(/Someone else deleted Reception\./);
    expect(notice).toBeVisible();
    await openForm("Ceremony");
    expect(screen.queryByText(/Someone else deleted Reception/)).toBeNull();
  });
});

describe("a detail asked for", () => {
  it("before the events are read opens the form at it once they are", async () => {
    const server = createEventServer();
    const first = await openEvents(server);
    first.unmount();
    server.coHost((events) => events);
    drawEvents(server);
    fireEvent.click(await screen.findByRole("button", { name: "Add dress code for Ceremony" }), {
      detail: 1,
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Dress code")));
  });

  it("shows three events where there is no side column, and the rest when asked", async () => {
    const day = (n: number) =>
      eventRow({ id: `evt_${n}`, name: `Event ${n}`, startAt: `2026-11-1${n}T10:00:00+11:00` });
    await openEvents(createEventServer([1, 2, 3, 4, 5].map(day)), { width: () => NARROW });
    const asked = () => screen.queryAllByRole("button", { name: /^Add address for/ });
    expect(asked()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    await waitFor(() => expect(asked()).toHaveLength(5));
    await waitFor(() => expect(document.activeElement).toBe(asked()[3]));
    expect(screen.queryByRole("button", { name: /^Show \d+ more$/ })).toBeNull();
  });
});

describe("Add event", () => {
  const press = (by: MouseEventInit & { pointerType?: string }) => {
    const click = new MouseEvent("click", { bubbles: true, ...by });
    Object.defineProperty(click, "pointerType", { value: by.pointerType ?? "" });
    fireEvent(screen.getAllByRole("button", { name: "Add event" })[0]!, click);
  };

  it.each([
    ["the keyboard", { detail: 0 }, true],
    ["a mouse", { detail: 1, pointerType: "mouse" }, true],
    ["a finger", { detail: 1, pointerType: "touch" }, false],
  ])("from %s: goes to the name, or leaves the on-screen keyboard down", async (_how, by, goes) => {
    await openEvents(createEventServer());
    press(by);
    const name = await screen.findByLabelText("Name");
    expect(document.activeElement === name).toBe(goes);
  });
});

describe("the page's heading", () => {
  it.each([
    [[CEREMONY], "1 event on one day"],
    [[CEREMONY, RECEPTION], "2 events on one day"],
    [[{ ...CEREMONY, startAt: "soon" }], "1 event"],
    [[], "Events"],
  ])("counts %#", async (events, words) => {
    await openEvents(createEventServer(events));
    expect(screen.getAllByRole("heading", { level: 3 })[0]).toHaveTextContent(
      new RegExp(`^${words}$`),
    );
  });
});

describe("the question before a delete", () => {
  it("leaves the linked tasks unless told, and forgets the choice of a question cancelled", async () => {
    const server = createEventServer();
    const linkedTasks = [
      {
        id: "task_1",
        title: "Speeches",
        eventId: "evt_2",
        frozenRunAt: null,
        frozenTimezone: null,
      },
    ];
    server.state.preview = {
      invitationRemoves: 1,
      replyRemoves: 1,
      plan: { ...EMPTY_PLAN, eventRemoves: [{ id: "evt_2", name: "Reception" }], linkedTasks },
    };
    await openEvents(server);
    await openForm("Reception");
    pressDelete();
    const first = await screen.findByRole("dialog", { name: "Delete Reception?" });
    expect(
      within(first)
        .getAllByRole("listitem")
        .map((el) => el.textContent),
    ).toEqual(expect.arrayContaining(["1 invitation", "1 reply"]));
    expect(first).not.toHaveTextContent("priced per guest");
    fireEvent.click(within(first).getByRole("checkbox"));
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await confirmDelete("Delete Reception?");
    await waitFor(() => expect(server.applies()).toEqual([{ changeId: expect.any(String) }]));
  });
});

describe("a dress code colour", () => {
  it("is renamed, and taken away, without touching the one beside it", async () => {
    const server = createEventServer([
      {
        ...CEREMONY,
        dressCodePalette: [
          { name: "Sage", color: "#9caf88" },
          { name: "Blush", color: "#e8b4b8" },
          { name: "Ivory", color: "#fffff0" },
        ],
      },
    ]);
    await openEvents(server);
    await openForm("Ceremony");
    type("Swatch 2 name", "Rose");
    fireEvent.click(screen.getByRole("button", { name: "Remove swatch 1" }));
    pressSave();
    await formGone();
    expect(server.state.events[0]!.dressCodePalette).toEqual([
      { name: "Rose", color: "#e8b4b8" },
      { name: "Ivory", color: "#fffff0" },
    ]);
  });
});
