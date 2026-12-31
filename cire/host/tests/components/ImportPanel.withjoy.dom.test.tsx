import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

import ImportPanel from "../../src/components/ImportPanel";
import { formatImportError } from "../../src/lib/import-errors";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

const NONE = { items: [], more: 0 };

const JANE = {
  row: 2,
  about: "gst_john hh_1",
  now: "Jane Smith",
  was: "John Smith",
  fileWith: ["Mary Smith"],
  with: ["Mary Smith"],
  answer: null as "same" | "new" | null,
};

const SAME_NAME = {
  row: 5,
  about: "gst_omar hh_2",
  now: "Omar Diaz",
  was: "Omar Diaz",
  fileWith: ["Lena Diaz"],
  with: ["Iris Diaz"],
  answer: null as "same" | "new" | null,
};

const BEN = {
  row: 8,
  about: "gst_ben hh_3",
  guest: "Ben Lee",
  with: ["Ana Lee"],
  fileWith: ["Carla Silva"],
  joins: ["Carla Silva"],
  inTheWay: [] as string[],
  answer: "keep" as "keep" | "move",
};

const report = (extra: object = {}) => ({
  kind: "export",
  households: 41,
  guests: 86,
  mainEvent: null,
  eventOptions: ["Ceremony", "Rehearsal"],
  sideEvents: NONE,
  ignored: [],
  unnamedRows: { rows: [], more: 0 },
  identity: [],
  regrouped: [],
  added: NONE,
  notInvited: NONE,
  leaving: NONE,
  apart: NONE,
  plusOnes: NONE,
  emptied: NONE,
  ...extra,
});

const previewOf = (withJoy: object, extra: object = {}) =>
  Response.json({
    changeId: "chg_1",
    scope: "guests",
    warnings: [],
    clears: null,
    ...planned({}),
    withJoy,
    ...extra,
  });

const planned = (over: object) => ({
  plan: {
    eventCreates: [],
    eventUpdates: [],
    eventRemoves: [],
    familyCreates: [],
    familyRemoves: [],
    guestCreates: [],
    guestUpdates: [],
    guestRemoves: [],
    guestMoves: 0,
    eventLinkCreates: [],
    eventLinkRemoves: [],
    warnings: [],
    ...over,
  },
});

const CSV = "First Name,Last Name,Name on Envelope,Party\nJane,Smith,,1";

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const noButton = (name: string) => expect(screen.queryByRole("button", { name })).toBeNull();
const group = (name: RegExp) => screen.getByRole("radiogroup", { name });
const answer = (set: HTMLElement, name: string | RegExp) =>
  within(set).getByRole("radio", { name }) as HTMLInputElement;
// WARNING: happy-dom reports no `inline` display for a span, so a name read here has a space after each one.
const spoken = (name: string) =>
  new RegExp(`^${name.replace(/[?.]/g, "\\$&").replace(/(?=\\\.|,)/g, " ?")}$`);
const mainEvent = () =>
  screen.getByRole("combobox", {
    name: "Which event is everyone in this file invited to?",
  }) as HTMLSelectElement;
const reportHeading = () => screen.queryByRole("heading", { name: /^From WithJoy:/ });

function choose(name = "guests.csv", text = CSV) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([text], name, { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

async function pressPreview(response: Response) {
  authFetchMock.mockResolvedValueOnce(response);
  button("Preview").focus();
  fireEvent.click(button("Preview"));
  await waitFor(() => expect(button("Preview").hasAttribute("aria-disabled")).toBe(false));
}

async function previewed(withJoy: object, extra: object = {}) {
  render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
  choose();
  await pressPreview(previewOf(withJoy, extra));
  await waitFor(() => expect(reportHeading()).not.toBeNull());
}

async function pick(control: HTMLElement, value?: string) {
  control.focus();
  if (value === undefined) fireEvent.click(control);
  else fireEvent.change(control, { target: { value } });
  await waitFor(() => expect(button("Update preview")).toBeTruthy());
}

function held() {
  let settle: (response: Response) => void = () => {};
  authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (settle = resolve)));
  return (response: Response) => settle(response);
}

const sent = (call: number) =>
  JSON.parse((authFetchMock.mock.calls[call]![1] as { body: string }).body) as Record<
    string,
    unknown
  >;

const describedBy = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

describe("ImportPanel, a WithJoy file's preview", () => {
  it("opens with the report above the counts, nothing guessed and focus on Preview", async () => {
    await previewed(report({ identity: [JANE], regrouped: [BEN] }));

    expect(reportHeading()!.textContent).toBe("From WithJoy: 86 guests in 41 households");
    const counts = screen.getByRole("region", { name: "Diff counts" });
    expect(
      reportHeading()!.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(mainEvent().selectedOptions[0]!.textContent).toBe("Choose an event");
    expect(answer(group(/^Ben Lee is with/), "Keep with Ana Lee").checked).toBe(true);
    const jane = group(/^This file has Jane Smith/);
    expect(answer(jane, "Same guest").checked).toBe(false);
    expect(answer(jane, "Someone new").checked).toBe(false);
    noButton("Update preview");
    expect(document.activeElement).toBe(button("Preview"));
  });

  it("offers Update preview after a pick, says the counts are old, and holds Apply", async () => {
    await previewed(report({ regrouped: [BEN] }));
    expect(button("Apply import").disabled).toBe(false);
    const said = screen.getByRole("status");
    expect(said.textContent).toBe("");

    await pick(mainEvent(), "Ceremony");
    expect(document.activeElement).toBe(mainEvent());
    expect(screen.getByRole("status")).toBe(said);
    expect(said.textContent).toBe("The counts are from before your changes.");
    expect(button("Apply import").disabled).toBe(true);
    expect(describedBy(button("Apply import"))).toBe("Update the preview first.");

    const move = answer(group(/^Ben Lee is with/), "Move to Carla Silva");
    await pick(move);
    expect(document.activeElement).toBe(move);
    expect(move.checked).toBe(true);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends every pick in one request, keeps the old preview busy, then heads the new one", async () => {
    await previewed(
      report({ identity: [JANE], regrouped: [{ ...BEN, row: 2, about: JANE.about }] }),
    );
    await pick(mainEvent(), "Ceremony");
    await pick(answer(group(/^This file has Jane Smith/), "Same guest"));
    await pick(answer(group(/^Ben Lee is with/), "Move to Carla Silva"));

    const settle = held();
    const update = button("Update preview");
    update.focus();
    fireEvent.click(update);
    fireEvent.click(update);
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(document.querySelector('[aria-busy="true"]')!.contains(reportHeading())).toBe(true);
    expect(document.activeElement).toBe(update);
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(sent(1)).toEqual({
      guestsCsv: CSV,
      mainEvent: "Ceremony",
      answers: [{ row: 2, about: JANE.about, person: "same", place: "move" }],
    });

    settle(
      previewOf(
        report({
          guests: 87,
          mainEvent: "Ceremony",
          identity: [{ ...JANE, answer: "same" }],
          regrouped: [{ ...BEN, row: 2, about: JANE.about, answer: "move" }],
        }),
      ),
    );
    await waitFor(() => expect(reportHeading()!.textContent).toContain("87 guests"));
    expect(document.activeElement).toBe(reportHeading());
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    noButton("Update preview");
    expect(button("Apply import").disabled).toBe(false);
  });

  it("drops Update preview when a pick goes back to what the preview shows", async () => {
    await previewed(report({ mainEvent: "Ceremony", regrouped: [BEN] }));
    await pick(mainEvent(), "Rehearsal");
    const ben = group(/^Ben Lee is with/);
    await pick(answer(ben, "Move to Carla Silva"));
    fireEvent.click(answer(ben, "Keep with Ana Lee"));
    mainEvent().focus();
    fireEvent.change(mainEvent(), { target: { value: "Ceremony" } });

    await waitFor(() => noButton("Update preview"));
    expect(document.activeElement).toBe(mainEvent());
    expect(button("Apply import").disabled).toBe(false);
    expect(screen.queryByText(/The counts are from before/)).toBeNull();
  });

  it("holds Apply while a question of who a guest is has no answer, and says so", async () => {
    await previewed(report({ identity: [JANE, SAME_NAME] }));
    expect(button("Apply import").disabled).toBe(true);
    expect(describedBy(button("Apply import"))).toBe("Answer the 2 open questions above first.");
    expect(screen.getByRole("status").textContent).toContain("2 questions are still open.");

    await pick(answer(group(/^This file has Jane Smith/), "Someone new"));
    expect(describedBy(button("Apply import"))).toBe("Answer the open question above first.");
    expect(screen.getByRole("status").textContent).toContain("1 question is still open.");
  });

  it.each([
    [500, "stop here", "stop here"],
    [429, "Too many requests", "Too many changes at once. Wait a minute and try again."],
  ])(
    "shows an update refused with %i as a failed preview, and keeps the picks for the next one",
    async (status, error, shown) => {
      await previewed(report({ identity: [JANE] }));
      await pick(mainEvent(), "Ceremony");
      await pick(answer(group(/^This file has Jane Smith/), "Same guest"));

      authFetchMock.mockResolvedValueOnce(Response.json({ error }, { status }));
      button("Update preview").focus();
      fireEvent.click(button("Update preview"));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(shown));
      expect(reportHeading()).toBeNull();
      noButton("Apply import");
      expect(document.activeElement).toBe(button("Preview"));

      await pressPreview(previewOf(report({ mainEvent: "Ceremony" })));
      expect(sent(2)).toEqual({
        guestsCsv: CSV,
        mainEvent: "Ceremony",
        answers: [{ row: 2, about: JANE.about, person: "same" }],
      });
    },
  );

  it("forgets the report, its notice and the picks on Reset, and on another file", async () => {
    const notice = () => screen.queryByText(/^Guests only —/)?.textContent;
    await previewed(report());
    for (const leave of [() => fireEvent.click(button("Reset")), () => choose("other.csv")]) {
      expect(notice()).toBe(
        "Guests only — your guest list will be updated from this file. Your events won't be touched.",
      );
      await pick(mainEvent(), "Ceremony");
      leave();
      await waitFor(() => expect(reportHeading()).toBeNull());
      expect(notice()).toBe(
        "Guests only — your guest list and who's invited to what will be updated to match this file. Your events won't be touched.",
      );
      await pressPreview(previewOf(report()));
      await waitFor(() => expect(reportHeading()).not.toBeNull());
      expect(sent(authFetchMock.mock.calls.length - 1)).toEqual({ guestsCsv: CSV });
      expect(mainEvent().value).toBe("");
    }
  });

  it("asks for the events first when the wedding has none, and says what goes without them", async () => {
    await previewed(report({ eventOptions: [] }), planned({ guestCreates: [{}] }));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.getByText(
        "Your schedule has no events yet, so new guests are added without an invitation. Add your events under Events, then upload this file again.",
      ),
    ).toBeTruthy();
    expect(button("Apply import").disabled).toBe(false);
    expect(describedBy(button("Apply import"))).toBe("");
  });

  it("clears both ticks when the preview is updated", async () => {
    const ticked = { clears: { events: 0, households: 1 }, emailAttestations: 1 };
    await previewed(report(), ticked);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    await waitFor(() => expect(button("Apply import").disabled).toBe(false));

    await pick(mainEvent(), "Ceremony");
    authFetchMock.mockResolvedValueOnce(previewOf(report({ mainEvent: "Ceremony" }), ticked));
    fireEvent.click(button("Update preview"));
    await waitFor(() => noButton("Update preview"));
    const boxes = () => screen.getAllByRole("checkbox") as HTMLInputElement[];
    await waitFor(() => expect(boxes().map((box) => box.checked)).toEqual([false, false]));
    expect(describedBy(button("Apply import"))).toBe("Tick both boxes above first.");
  });

  it("keeps the picks when a co-host's change refuses Apply, and reopens a dropped answer", async () => {
    await previewed(
      report({ mainEvent: "Ceremony", identity: [{ ...JANE, answer: "same" }], regrouped: [BEN] }),
    );
    authFetchMock.mockResolvedValueOnce(
      Response.json({ error: "State changed since preview" }, { status: 409 }),
    );
    fireEvent.click(button("Apply import"));
    await waitFor(() => expect(reportHeading()).toBeNull());

    await pressPreview(
      previewOf(
        report({
          mainEvent: "Ceremony",
          identity: [{ ...JANE, about: "gst_john hh_9" }],
          regrouped: [BEN],
        }),
      ),
    );
    expect(sent(2)).toMatchObject({
      mainEvent: "Ceremony",
      answers: [
        { row: 2, about: JANE.about, person: "same" },
        { row: 8, about: BEN.about, place: "keep" },
      ],
    });
    await waitFor(() => expect(reportHeading()).not.toBeNull());
    expect(answer(group(/^This file has Jane Smith/), "Same guest").checked).toBe(false);
    expect(describedBy(button("Apply import"))).toBe("Answer the open question above first.");
  });
});

describe("ImportPanel, what an import of a WithJoy file leaves to know", () => {
  const PICK =
    "WithJoy doesn't say who is invited, so Cire invites new guests to the one you pick.";
  const UNPICKED = "No main event picked, so new guests aren't invited to one yet.";

  it("says what applying with no main event does, and lets Apply go ahead", async () => {
    await previewed(report(), planned({ guestCreates: [{}] }));
    expect(describedBy(mainEvent())).toBe(
      `${PICK} If you pick none, new guests are added without an invitation to a main event.`,
    );
    expect(button("Apply import").disabled).toBe(false);
    expect(describedBy(button("Apply import"))).toBe(UNPICKED);

    await pick(mainEvent(), "Ceremony");
    expect(describedBy(mainEvent())).toBe(PICK);
    expect(describedBy(button("Apply import"))).toBe("Update the preview first.");
  });

  it.each([
    ["the file adds nobody", report(), {}],
    ["a main event is picked", report({ mainEvent: "Ceremony" }), { guestCreates: [{}] }],
  ])("says nothing beside Apply when %s", async (_when, file, plan) => {
    await previewed(file, planned(plan));
    expect(button("Apply import").disabled).toBe(false);
    expect(describedBy(button("Apply import"))).toBe("");
  });

  it("says how many guests move, and nothing when none do", async () => {
    await previewed(report(), planned({ guestMoves: 2 }));
    expect(screen.getByText("2 guests move to another household.")).toBeTruthy();
    await pressPreview(previewOf(report(), planned({ guestMoves: 1 })));
    await waitFor(() =>
      expect(screen.getByText("1 guest moves to another household.")).toBeTruthy(),
    );
    await pressPreview(previewOf(report(), planned({ guestMoves: 0 })));
    await waitFor(() => expect(reportHeading()).not.toBeNull());
    expect(screen.queryByText(/to another household\.$/)).toBeNull();
  });

  it("counts the guests who moved once the import is applied", async () => {
    await previewed(report(), planned({ guestMoves: 2 }));
    authFetchMock.mockResolvedValueOnce(
      Response.json({
        summary: {
          changeId: "chg_1",
          eventsCreated: 0,
          eventsUpdated: 0,
          eventsRemoved: 0,
          familiesCreated: 0,
          familiesRemoved: 0,
          guestsCreated: 0,
          guestsUpdated: 0,
          guestsRemoved: 0,
        },
      }),
    );
    fireEvent.click(button("Apply import"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/-0 \/ 2 moved$/));
  });

  it("sends the couple back to Preview when Apply finds a question with no answer", async () => {
    await previewed(report({ mainEvent: "Ceremony", identity: [{ ...JANE, answer: "same" }] }));
    authFetchMock.mockResolvedValueOnce(
      Response.json(
        {
          error: "Say who each guest is — re-open the preview",
          reason: "answers_missing",
        },
        { status: 422 },
      ),
    );
    fireEvent.click(button("Apply import"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Cire has a question about a guest in this file. Press Preview, answer it, then apply.",
      ),
    );
    expect(reportHeading()).toBeNull();

    await pressPreview(previewOf(report()));
    expect(sent(2)).toMatchObject({
      mainEvent: "Ceremony",
      answers: [{ row: 2, about: JANE.about, person: "same" }],
    });
  });
});

describe("ImportPanel, when another file is chosen while the first is out", () => {
  const idle = () =>
    waitFor(() => expect(button("Preview").hasAttribute("aria-disabled")).toBe(false));
  const refusal = () =>
    Response.json(
      { error: "Malformed spreadsheet", reason: "stop here", row: 4, column: 16, sheet: "guests" },
      { status: 422 },
    );
  const nothingShown = () => {
    expect(reportHeading()).toBeNull();
    noButton("Apply import");
    expect(screen.queryByRole("alert")).toBeNull();
  };

  it("drops the first file's preview", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose();
    const settle = held();
    fireEvent.click(button("Preview"));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    choose("other.csv");
    settle(previewOf(report()));
    await idle();
    nothingShown();
  });

  it("drops the first file's updated preview, and its picks", async () => {
    await previewed(report());
    await pick(mainEvent(), "Ceremony");
    const settle = held();
    fireEvent.click(button("Update preview"));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    choose("other.csv");
    settle(previewOf(report({ mainEvent: "Ceremony" })));
    await idle();
    nothingShown();
    await pressPreview(previewOf(report()));
    expect(sent(2)).toEqual({ guestsCsv: CSV });
  });

  it.each(["Preview", "Update preview"])(
    "drops the first file's refusal, from %s",
    async (pressed) => {
      await previewed(report());
      await pick(mainEvent(), "Ceremony");
      const settle = held();
      fireEvent.click(button(pressed));
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      choose("other.csv");
      settle(refusal());
      await idle();
      nothingShown();
    },
  );

  it("sends nothing of a file still being read", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    authFetchMock.mockImplementation(async () => previewOf(report()));
    choose("a.csv", "OLD");
    fireEvent.click(button("Preview"));
    choose("b.csv", "NEW");
    await idle();
    nothingShown();
    expect(authFetchMock).not.toHaveBeenCalled();
    fireEvent.click(button("Preview"));
    await waitFor(() => expect(reportHeading()).not.toBeNull());
    expect(sent(0)).toEqual({ guestsCsv: "NEW" });
  });

  it("takes a refusal on screen away with the file it was about", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose();
    await pressPreview(refusal());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("row 4"));
    choose("other.csv");
    await waitFor(() => nothingShown());
  });
});

describe("ImportPanel, the questions of a WithJoy file", () => {
  it("asks about a guest with another name in Cire, and says what someone new goes without", async () => {
    await previewed(report({ identity: [JANE] }));
    const jane = screen.getByRole("radiogroup", {
      name: spoken(
        "This file has Jane Smith where Cire has John Smith. Same guest, or someone new?",
      ),
    });
    expect(describedBy(answer(jane, "Someone new"))).toBe(
      "Someone new doesn't get the reply or the invite of the guest in Cire.",
    );
    noButton("Same guest for all");
  });

  it("asks about a guest of the same name, and answers three or more of those at once", async () => {
    const askedOf = (row: number) => ({ ...SAME_NAME, row, about: `gst_${row} hh_${row}` });
    const three = [5, 6, 7].map(askedOf);
    await previewed(report({ identity: [JANE, ...three.with(2, { ...three[2]!, fileWith: [] })] }));
    const name =
      "Omar Diaz is with Lena Diaz in this file, and with Iris Diaz in Cire. Same guest, or someone new?";
    expect(screen.getAllByRole("radiogroup", { name })).toHaveLength(2);
    group(/^Omar Diaz is in a household of one in this file, and with Iris Diaz in Cire\./);

    await pick(button("Same guest for all"));
    for (const omar of screen.getAllByRole("radiogroup", { name: /^Omar Diaz/ })) {
      expect(answer(omar, "Same guest").checked).toBe(true);
    }
    expect(answer(group(/^This file has Jane Smith/), "Same guest").checked).toBe(false);
  });

  it("asks where a regrouped guest goes, and says who is in the way", async () => {
    const alone = {
      ...BEN,
      row: 9,
      about: "gst_dan hh_4",
      guest: "Dan Roe",
      with: ["Kai Roe", "Mia Roe", "Noa Roe"],
      joins: [],
      inTheWay: ["Eli Fox"],
    };
    const third = { ...BEN, row: 10, about: "gst_zoe hh_5", guest: "Zoe Lim" };
    await previewed(report({ regrouped: [BEN, alone, third] }));
    const ben = screen.getByRole("radiogroup", {
      name: "Ben Lee is with Carla Silva in this file, and with Ana Lee in Cire. Keep, or move?",
    });
    expect(describedBy(answer(ben, "Move to Carla Silva"))).toBe(
      "A guest who moves keeps the reply and the seat, but needs the new household's invite code. The old code still opens the old household until you give that household a new one.",
    );
    const dan = group(/^Dan Roe/);
    answer(dan, spoken("Keep with Kai Roe, Mia Roe and others"));
    answer(dan, "Move to a household of one: Eli Fox is still with Carla Silva");

    await pick(button("Move all"));
    expect(answer(ben, "Move to Carla Silva").checked).toBe(true);
    fireEvent.click(button("Keep all"));
    await waitFor(() => noButton("Update preview"));
    expect(answer(ben, "Keep with Ana Lee").checked).toBe(true);
  });
});

describe("the two refusals of a WithJoy file", () => {
  it("say where the cell is, and name WithJoy's own column", () => {
    const refusal = (reason: string, column: number) =>
      formatImportError(422, {
        error: "Malformed spreadsheet",
        reason,
        row: 4,
        column,
        sheet: "guests",
      });
    const id = refusal("ID must be different on every row", 16);
    expect(id).toContain("row 4, column 16");
    expect(id).toContain("WithJoy's ID column");
    const reply = refusal("RSVP must end in Accept or Decline, or be blank", 17);
    expect(reply).toContain("row 4, column 17");
    expect(reply).toContain("WithJoy's RSVP columns");
  });
});
