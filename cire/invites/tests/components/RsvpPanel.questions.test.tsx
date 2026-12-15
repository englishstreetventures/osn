import { GUEST_RSVP_CONSENT, PLUS_ONE_RSVP_ATTESTATION } from "@cire/dietary";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RsvpQuestion } from "../../src/components/rsvp-answers";
import { RsvpPanel, type RsvpPanelProps } from "../../src/components/RsvpPanel";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";
import { description } from "../test-support/described";

vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const EVENT = "evt-1";

const event: EventSummary = {
  id: EVENT,
  name: "Dinner",
  description: "",
  startAt: "2027-09-18T16:00:00+10:00",
  endAt: "2027-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const member = (guestId: string, firstName: string, plusOneOf: string | null = null) =>
  ({
    guestId,
    firstName,
    lastName: "Okafor",
    nickname: null,
    eventIds: [EVENT],
    plusOneOf,
  }) satisfies FamilyMember;

const ada = member("ada", "Ada");
const bo = member("bo", "Bo");
const pat = member("pat", "Pat", "ada");

const MEAL = "What would you like to eat?";
const SONG = "Which song gets you dancing?";
const BUS = "Will you take the bus home?";

const meal: RsvpQuestion = {
  id: "meal",
  kind: "meal",
  scope: "person",
  prompt: MEAL,
  rev: 3,
  options: [
    { id: "lamb", label: "Lamb" },
    { id: "fish", label: "Barramundi" },
  ],
};
const song: RsvpQuestion = {
  id: "song",
  kind: "text",
  scope: "person",
  prompt: SONG,
  rev: 1,
  options: [],
};
const bus: RsvpQuestion = {
  id: "bus",
  kind: "yes_no",
  scope: "household",
  prompt: BUS,
  rev: 2,
  options: [],
};

const answer = (questionId: string, guestId: string | null, over: object) => ({
  questionId,
  eventId: EVENT,
  guestId,
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
  ...over,
});
const adaLamb = answer("meal", "ada", { optionId: "lamb" });
const adaDuck = answer("meal", "ada", {
  optionId: "duck",
  optionRetired: true,
  retiredLabel: "Duck",
});
const SEAT = "Where would you like to sit?";
const adaSeat = answer("seat", "ada", {
  textValue: "By the window",
  asked: false,
  prompt: SEAT,
});
const busYes = answer("bus", null, { boolValue: true });

const reply = (
  guestId: string,
  status: RsvpSummary["status"] = "attending",
  consentCurrent = true,
): RsvpSummary => ({
  guestId,
  eventId: EVENT,
  status,
  dietary: "",
  dietaryPresets: [],
  consentCurrent,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function serve(...responses: Response[]) {
  const spy = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  for (const response of responses) spy.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", spy);
  return spy;
}

const bodyOf = (spy: ReturnType<typeof serve>, call = 0) =>
  JSON.parse(spy.mock.calls[call]![1].body as string) as {
    consentVersion: string;
    rsvps: Record<string, unknown>[];
    answers?: Record<string, unknown>[];
  };

function open(props: Partial<RsvpPanelProps> = {}) {
  return render(() => (
    <RsvpPanel
      event={event}
      members={[ada]}
      questions={[meal, song, bus]}
      apiUrl="https://api.test"
      onClose={() => {}}
      {...props}
    />
  ));
}

function openPage(start: Partial<RsvpPanelProps>) {
  const [page, set] = createSignal<Partial<RsvpPanelProps>>(start);
  const onClose = vi.fn();
  const onReread = vi.fn<NonNullable<RsvpPanelProps["onReread"]>>(async () => null);
  const view = render(() => (
    <RsvpPanel
      event={event}
      members={page().members ?? [ada]}
      questions={page().questions ?? [meal, song, bus]}
      existingRsvps={page().existingRsvps}
      answers={page().answers}
      answeringAs={page().answeringAs}
      closed={page().closed}
      apiUrl="https://api.test"
      onClose={onClose}
      onSubmitted={(existingRsvps, answers) => set((now) => ({ ...now, existingRsvps, answers }))}
      onReread={onReread}
    />
  ));
  const update = (over: Partial<RsvpPanelProps>) => {
    set((now) => ({ ...now, ...over }));
    flush();
  };
  const rereadGives = (rsvps: RsvpSummary[], answers: unknown) =>
    onReread.mockImplementationOnce(async () => {
      update({ existingRsvps: rsvps, answers });
      return { rsvps, answers };
    });
  return { ...view, update, onClose, onReread, rereadGives };
}

function card(name: string): HTMLElement {
  const legend = [...document.querySelectorAll("legend")].find((l) =>
    (l.textContent ?? "").includes(name),
  );
  if (!legend) throw new Error(`no group for ${name}`);
  return legend.closest("fieldset") as HTMLElement;
}
const household = () => card("For your household");
const says = (name: string, words: "Attending" | "Not attending") =>
  fireEvent.click(within(card(name)).getByRole("button", { name: words }));
const choice = (within_: HTMLElement, group: string, option: string) =>
  within(within(within_).getByRole("radiogroup", { name: group })).getByRole("radio", {
    name: option,
  }) as HTMLInputElement;
const choose = (within_: HTMLElement, group: string, option: string) =>
  fireEvent.click(choice(within_, group, option));
const songOf = (name: string) =>
  within(card(name)).getByRole("textbox", { name: SONG }) as HTMLInputElement;
const type = (el: HTMLInputElement, value: string) => fireEvent.input(el, { target: { value } });
const clearing = (within_: HTMLElement, prompt: string) =>
  within(within_).getByRole("button", { name: `Clear your answer: ${prompt}` });
const tick = () => screen.getByRole("checkbox", { name: /^I (agree|confirm)/ }) as HTMLInputElement;
const queryTick = () => screen.queryByRole("checkbox", { name: /^I (agree|confirm)/ });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const alertText = () => screen.getByRole("alert").textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the couple's questions on the RSVP form", () => {
  it("appear for a guest who is coming, each named by its prompt and left to choose", () => {
    open({ members: [ada, bo] });
    expect(screen.queryByText(MEAL)).toBeNull();
    says("Ada", "Attending");

    const radios = within(within(card("Ada")).getByRole("radiogroup", { name: MEAL }));
    expect(radios.getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([
      false,
      false,
    ]);
    expect(description(within(card("Ada")).getByRole("radiogroup", { name: MEAL }))).toBe(
      "Optional",
    );
    expect(description(songOf("Ada"))).toBe("Optional");
    expect(songOf("Ada").maxLength).toBe(300);
    expect(within(card("Bo")).queryByText(MEAL)).toBeNull();
    expect(within(household()).getByRole("radiogroup", { name: BUS })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Clear/ })).toBeNull();
  });

  it("can all be left unanswered, and no tick is asked for", async () => {
    const fetched = serve(json(200, { rsvps: [reply("ada"), reply("pat")], answers: [] }));
    const onReread = vi.fn();
    open({ members: [ada, pat], onReread });
    says("Ada", "Attending");
    says("Pat", "Attending");
    expect(queryTick()).toBeNull();
    save();
    await screen.findByText("Saved");
    const body = bodyOf(fetched);
    expect(body).not.toHaveProperty("answers");
    expect(body.consentVersion).toBe(GUEST_RSVP_CONSENT.version);
    expect(body.rsvps).toMatchObject([
      { guestId: "ada", dietaryConsent: false },
      {
        guestId: "pat",
        dietaryConsent: false,
        dietaryAttestation: "",
        dietaryAttestedName: "Pat Okafor",
      },
    ]);
    expect(onReread).not.toHaveBeenCalled();
  });

  it("send each person's answers under one tick that names them all", async () => {
    const fetched = serve(json(200, { rsvps: [] }));
    open({ members: [ada, bo, pat] });
    for (const name of ["Ada", "Bo", "Pat"]) says(name, "Attending");
    choose(card("Ada"), MEAL, "Lamb");
    type(songOf("Ada"), " Vogue ");
    choose(card("Pat"), MEAL, "Barramundi");
    choose(household(), BUS, "No");

    expect(screen.getAllByRole("checkbox", { name: /^I / })).toHaveLength(1);
    expect(tick().closest("label")?.textContent).toBe(
      `${GUEST_RSVP_CONSENT.text("Ada")} ${PLUS_ONE_RSVP_ATTESTATION.added("Pat")} See our privacy notice (opens in a new tab).`,
    );
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    const body = bodyOf(fetched);
    expect(body.answers).toEqual([
      { questionId: "meal", guestId: "ada", rev: 3, optionId: "lamb" },
      { questionId: "song", guestId: "ada", rev: 1, textValue: "Vogue" },
      { questionId: "meal", guestId: "pat", rev: 3, optionId: "fish" },
      { questionId: "bus", rev: 2, boolValue: false },
    ]);
    expect(body.rsvps.map((r) => [r.guestId, r.dietaryConsent, r.dietaryAttestedName])).toEqual([
      ["ada", true, undefined],
      ["bo", false, undefined],
      ["pat", true, "Pat Okafor"],
    ]);
    expect(body.rsvps[2]).toMatchObject({
      dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
    });
  });

  it("redraw nothing around the letter a guest types", () => {
    const { container } = open({
      members: [ada, bo],
      existingRsvps: [{ ...reply("ada"), dietary: "nuts" }, reply("bo")],
      answers: [adaLamb, busYes, answer("song", "ada", { textValue: "Waterloo" })],
    });
    const drawn = new MutationObserver(() => {});
    drawn.observe(container, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    const redrawnBy = (el: HTMLElement, value: string) => {
      fireEvent.input(el, { target: { value } });
      flush();
      return drawn.takeRecords().map((record) => record.target);
    };
    const diet = within(card("Ada")).getByRole("textbox", { name: "Anything else" });

    redrawnBy(songOf("Ada"), "Waterlo");
    redrawnBy(diet, "nut");
    expect(redrawnBy(songOf("Ada"), "Waterl")).toEqual([]);
    expect(redrawnBy(diet, "nu")).toEqual([]);
    drawn.disconnect();
  });
});

describe("the one tick", () => {
  it("unticks when somebody new joins it, and never ticks itself again", () => {
    open({ members: [ada, bo] });
    says("Ada", "Attending");
    says("Bo", "Attending");
    choose(card("Ada"), MEAL, "Lamb");
    fireEvent.click(tick());
    expect(tick().checked).toBe(true);

    choose(card("Bo"), MEAL, "Lamb");
    expect(tick().checked).toBe(false);
    fireEvent.click(clearing(card("Bo"), MEAL));
    expect(tick().closest("label")?.textContent).not.toContain("Bo");
    expect(tick().checked).toBe(false);
  });

  it("stays as it is when somebody leaves it", () => {
    open({ members: [ada, bo] });
    says("Ada", "Attending");
    says("Bo", "Attending");
    choose(card("Ada"), MEAL, "Lamb");
    choose(card("Bo"), MEAL, "Lamb");
    fireEvent.click(tick());
    says("Bo", "Not attending");
    expect(tick().checked).toBe(true);
  });

  it("opens ticked over answers everyone named has agreed to, and can be taken back", async () => {
    const fetched = serve();
    open({ existingRsvps: [reply("ada")], answers: [adaLamb] });
    expect(tick().checked).toBe(true);
    fireEvent.click(tick());
    says("Ada", "Not attending");
    says("Ada", "Attending");
    expect(tick().checked).toBe(false);
    save();
    await waitFor(() =>
      expect(alertText()).toContain(
        "Please tick the box to let us store this for Ada, or clear it.",
      ),
    );
    expect(description(tick())).toContain("Please tick the box");
    expect(tick().getAttribute("aria-invalid")).toBe("true");
    expect(fetched).not.toHaveBeenCalled();

    type(songOf("Ada"), "Vogue");
    expect(alertText()).toContain("Please tick the box");
    fireEvent.click(tick());
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(alertText()).toContain("Please tick the box"));
    says("Ada", "Not attending");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lets a guest say they are coming without agreeing to somebody else's household answer", async () => {
    const fetched = serve(json(200, { rsvps: [], answers: [busYes] }));
    open({ members: [ada, bo], existingRsvps: [reply("ada")], answers: [busYes] });
    expect(choice(household(), BUS, "Yes").checked).toBe(true);
    says("Bo", "Attending");
    expect(queryTick()).toBeNull();
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched)).not.toHaveProperty("answers");
  });

  it("names the member answering when a household answer is changed, and sends their tick", async () => {
    const fetched = serve(json(200, {}));
    open({
      members: [ada, bo],
      existingRsvps: [reply("ada"), reply("bo", "declined")],
      answers: [busYes],
      answeringAs: "bo",
    });
    expect(queryTick()).toBeNull();
    choose(household(), BUS, "No");
    expect(tick().closest("label")?.textContent).toContain(GUEST_RSVP_CONSENT.text("Bo"));
    expect(tick().checked).toBe(false);
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(bodyOf(fetched)).toMatchObject({
      rsvps: [{ guestId: "bo", status: "declined", dietaryConsent: true }],
      answers: [{ questionId: "bus", rev: 2, boolValue: false }],
    });
    expect(bodyOf(fetched).rsvps).toHaveLength(1);
  });

  it.each([
    ["an answer", () => type(songOf("Ada"), "Vogue")],
    ["another choice", () => choose(card("Ada"), MEAL, "Barramundi")],
    [
      "a dietary need",
      () => fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" })),
    ],
    ["a household answer", () => choose(household(), BUS, "Yes")],
  ])(
    "that came from a stored record unticks at %s given here, and one made here stays",
    (_, give) => {
      open({ existingRsvps: [reply("ada")], answers: [adaLamb] });
      expect(tick().checked).toBe(true);
      give();
      expect(tick().checked).toBe(false);
      fireEvent.click(tick());
      type(songOf("Ada"), "Toxic");
      expect(tick().checked).toBe(true);
    },
  );

  it("first appears unticked over something new for a guest whose record stands for something else", () => {
    open({ existingRsvps: [reply("ada")], answers: [busYes] });
    expect(queryTick()).toBeNull();
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" }));
    expect(tick().checked).toBe(false);
  });

  it("stays ticked from a stored record through a clear and a change of reply", () => {
    const adaSong = answer("song", "ada", { textValue: "Vogue" });
    open({ existingRsvps: [reply("ada")], answers: [adaLamb, adaSong] });
    fireEvent.click(clearing(card("Ada"), SONG));
    expect(tick().checked).toBe(true);
    says("Ada", "Not attending");
    says("Ada", "Attending");
    expect(tick().checked).toBe(true);
  });

  it("asks for nothing on a no", async () => {
    const fetched = serve(json(200, { rsvps: [], answers: [] }));
    open({ existingRsvps: [reply("ada", "attending", false)], answers: [adaLamb, busYes] });
    says("Ada", "Not attending");
    expect(queryTick()).toBeNull();
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched)).not.toHaveProperty("answers");
  });
});

describe("answers on file", () => {
  it("prefill, and a clear is sent as one, naming the plus-one it is for", async () => {
    const patFish = answer("meal", "pat", { optionId: "fish" });
    const fetched = serve(json(200, { rsvps: [], answers: [adaLamb] }));
    open({
      members: [ada, pat],
      existingRsvps: [reply("ada"), reply("pat")],
      answers: [adaLamb, patFish, { ...adaSeat, eventId: "evt-2" }],
    });
    expect(screen.queryByText("By the window")).toBeNull();
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(choice(card("Pat"), MEAL, "Barramundi").checked).toBe(true);
    fireEvent.click(clearing(card("Pat"), MEAL));
    expect(choice(card("Pat"), MEAL, "Barramundi").checked).toBe(false);
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched).answers).toEqual([{ questionId: "meal", guestId: "pat", clear: true }]);
    expect(bodyOf(fetched).rsvps).toMatchObject([
      {
        guestId: "pat",
        dietaryConsent: false,
        dietaryAttestation: "",
        dietaryAttestedName: "Pat Okafor",
      },
    ]);
  });

  it("say when the choice made is no longer on offer, choosing nothing in its place", () => {
    open({ existingRsvps: [reply("ada")], answers: [adaDuck] });
    const group = within(card("Ada")).getByRole("radiogroup", { name: MEAL });
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([false, false]);
    expect(description(group)).toContain("Duck is no longer on offer. Please choose again.");
    expect(clearing(card("Ada"), MEAL)).toBeTruthy();
    choose(card("Ada"), MEAL, "Lamb");
    expect(within(card("Ada")).queryByText(/no longer on offer/)).toBeNull();
  });

  it("to a question no longer asked show in words, with Clear and Undo and nothing to change", async () => {
    const fetched = serve(json(200, { rsvps: [], answers: [] }));
    open({ questions: undefined, existingRsvps: [reply("ada")], answers: [adaSeat] });
    expect(within(card("Ada")).getByText("By the window")).toBeTruthy();
    expect(within(card("Ada")).queryByRole("textbox")).toBeNull();

    const clear = clearing(card("Ada"), SEAT);
    clear.focus();
    fireEvent.click(clear);
    expect(within(card("Ada")).getByText("Cleared")).toBeTruthy();
    const undo = within(card("Ada")).getByRole("button", { name: `Undo: ${SEAT}` });
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(within(card("Ada")).getByText("By the window")).toBeTruthy();
    expect(document.activeElement).toBe(clearing(card("Ada"), SEAT));

    fireEvent.click(clearing(card("Ada"), SEAT));
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched).answers).toEqual([{ questionId: "seat", guestId: "ada", clear: true }]);
  });

  it("come back with the next save's, not the ones the page opened with", async () => {
    const boLamb = answer("meal", "bo", { optionId: "lamb" });
    serve(json(200, { rsvps: [reply("ada")], answers: [adaLamb, boLamb] }));
    const onSubmitted = vi.fn();
    const [page, setPage] = createSignal<Partial<RsvpPanelProps>>({});
    const first = render(() => (
      <RsvpPanel
        event={event}
        members={[ada]}
        questions={page().questions ?? [meal, song]}
        existingRsvps={page().existingRsvps}
        answers={page().answers}
        closed={page().closed}
        apiUrl="https://api.test"
        onClose={() => {}}
        onSubmitted={onSubmitted}
      />
    ));
    says("Ada", "Attending");
    choose(card("Ada"), MEAL, "Lamb");
    fireEvent.click(tick());
    save();
    await screen.findByText("Saved");
    const [rows, answers] = onSubmitted.mock.calls[0] as [RsvpSummary[], unknown];
    expect(answers).toEqual([adaLamb, boLamb]);

    const later = {
      questions: [song, bus],
      existingRsvps: [{ ...reply("ada"), submittedBy: { guestId: "bo", firstName: "Bo" } }],
      answers: [answer("song", "ada", { textValue: "Vogue" })],
    };
    setPage(later);
    flush();
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(songOf("Ada").value).toBe("");
    expect(screen.queryByText(BUS)).toBeNull();
    expect(screen.queryByText("Answered by Bo")).toBeNull();
    setPage({ ...later, closed: true });
    flush();
    expect(within(card("Ada")).getByText("Vogue")).toBeTruthy();
    expect(within(card("Ada")).getByText("Answered by Bo")).toBeTruthy();
    expect(within(card("Ada")).getByText("Attending")).toBeTruthy();
    first.unmount();

    open({ existingRsvps: rows, answers });
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(tick().checked).toBe(true);
  });
});

describe("a no", () => {
  it("says what it removes, and gives the answers back when it is taken back", () => {
    open({
      members: [ada, bo],
      existingRsvps: [reply("ada"), reply("bo", "declined", false)],
      answers: [adaLamb, busYes],
    });
    const line = "Saving this reply removes Ada's meal choice and answers.";
    const householdLine = "Saving this reply removes your household's answers.";
    expect(screen.queryByText(line)).toBeNull();
    says("Ada", "Not attending");
    expect(within(card("Ada")).getByText(line)).toBeTruthy();
    expect(within(household()).getByText(householdLine)).toBeTruthy();
    expect(within(household()).queryByRole("radiogroup")).toBeNull();

    says("Ada", "Attending");
    expect(screen.queryByText(line)).toBeNull();
    expect(screen.queryByText(householdLine)).toBeNull();
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(choice(household(), BUS, "Yes").checked).toBe(true);
  });

  it("says nothing with nothing on file, and sends nothing that was typed", async () => {
    const fetched = serve(json(200, { rsvps: [], answers: [] }));
    open();
    says("Ada", "Attending");
    type(songOf("Ada"), "Vogue");
    says("Ada", "Not attending");
    expect(screen.queryByText(/Saving this reply removes/)).toBeNull();
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched)).not.toHaveProperty("answers");
  });

  it("for a plus-one carries the name it was shown under", async () => {
    const fetched = serve(json(200, { rsvps: [], answers: [] }));
    open({ members: [ada, pat] });
    says("Pat", "Not attending");
    save();
    await screen.findByText("Saved");
    expect(bodyOf(fetched).rsvps).toMatchObject([
      { guestId: "pat", dietaryAttestation: "", dietaryAttestedName: "Pat Okafor" },
    ]);
  });
});

describe("a save, and what another device did", () => {
  const both = { members: [ada, bo], answers: [adaLamb] };
  const boLamb = answer("meal", "bo", { optionId: "lamb" });
  const adaFish = answer("meal", "ada", { optionId: "fish" });

  it("sends only the reply that was changed here, and what the page had of the parts left alone", async () => {
    const fetched = serve(json(200, {}));
    const adaNeeds = { ...reply("ada"), dietary: "No nuts", dietaryPresets: ["other"] };
    openPage({ ...both, existingRsvps: [adaNeeds, reply("bo", "declined")] });
    choose(card("Ada"), MEAL, "Barramundi");
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(bodyOf(fetched).rsvps).toEqual([
      {
        guestId: "ada",
        eventId: EVENT,
        status: "attending",
        dietary: "No nuts",
        dietaryPresets: ["other"],
        dietaryConsent: true,
        unchanged: { status: "attending", dietary: "No nuts", dietaryPresets: ["other"] },
      },
    ]);
    expect(bodyOf(fetched).answers).toEqual([
      { questionId: "meal", guestId: "ada", rev: 3, optionId: "fish" },
    ]);
  });

  it("names no part the guest changed here as left alone", async () => {
    const fetched = serve(json(200, {}));
    openPage({ existingRsvps: [{ ...reply("ada", "declined"), dietary: "No nuts" }] });
    says("Ada", "Attending");
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" }));
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(bodyOf(fetched).rsvps).toMatchObject([
      { dietary: "No nuts", dietaryPresets: ["vegan"], unchanged: { dietary: "No nuts" } },
    ]);
    expect(Object.keys(bodyOf(fetched).rsvps[0]!.unchanged as object)).toEqual(["dietary"]);
  });

  it("takes in a reply and an answer somebody else gave, says whose, and stays open", async () => {
    const rows = [
      reply("ada"),
      { ...reply("bo"), dietary: "Coeliac", dietaryPresets: ["other"] },
      reply("pat"),
    ];
    serve(json(200, { rsvps: rows, answers: [adaLamb, boLamb, busYes] }));
    const { onClose } = openPage({
      members: [ada, bo, pat],
      existingRsvps: [reply("ada"), reply("bo", "declined")],
      answers: [adaLamb],
    });
    says("Pat", "Attending");
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        `Error: Bo's reply was changed to Attending while this page was open. Please check it. ${BUS}: this answer was changed while this page was open. Please check it.`,
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(
      within(card("Bo")).getByRole("button", { name: "Attending" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(choice(card("Bo"), MEAL, "Lamb").checked).toBe(true);
    expect(choice(household(), BUS, "Yes").checked).toBe(true);
  });

  it("says when an answer and dietary needs left alone have been changed", async () => {
    const rows = [{ ...reply("ada"), dietaryPresets: ["nuts"] }, reply("bo")];
    serve(json(200, { rsvps: rows, answers: [adaFish] }));
    openPage({ ...both, existingRsvps: [reply("ada")] });
    says("Bo", "Attending");
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        `Error: Ada's dietary requirements were changed while this page was open. Please check them. ${MEAL} (Ada): this answer was changed while this page was open. Please check it.`,
      ),
    );
    expect(choice(card("Ada"), MEAL, "Barramundi").checked).toBe(true);
  });

  it("says the household's answer went because nobody is coming, and not to add it again", async () => {
    const rows = [reply("ada", "declined"), reply("bo", "declined"), reply("pat", "declined")];
    serve(json(200, { rsvps: rows, answers: [] }));
    openPage({
      members: [ada, bo, pat],
      existingRsvps: [reply("ada"), reply("bo")],
      answers: [busYes],
    });
    says("Ada", "Not attending");
    says("Pat", "Not attending");
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "Error: Bo's reply was changed to Not attending while this page was open. Please check it. Your household's answers were removed, because nobody from your household is coming.",
      ),
    );
  });

  it("shows what the save left on file when RSVPs close while it is under way", async () => {
    let land!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (land = resolve)));
    const { update } = openPage({ existingRsvps: [{ ...reply("ada"), dietaryPresets: ["nuts"] }] });
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Nuts" }));
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" }));
    fireEvent.click(tick());
    save();
    update({ closed: true });
    land(json(200, { rsvps: [{ ...reply("ada"), dietaryPresets: ["vegan"] }], answers: [] }));
    const box = (name: string) =>
      within(card("Ada")).getByRole("checkbox", { name }) as HTMLInputElement;
    await waitFor(() => expect(box("Vegan").checked).toBe(true));
    expect(box("Nuts").checked).toBe(false);
  });

  it("reads the invite again when a part left alone has changed, keeps what was typed, and saves on the second press", async () => {
    const fetched = serve(json(409, { error: "reply_changed" }), json(200, {}));
    const { onReread, rereadGives } = openPage({ existingRsvps: [reply("ada")] });
    rereadGives([{ ...reply("ada"), dietaryPresets: ["nuts"] }], []);
    type(songOf("Ada"), "Vogue");
    fireEvent.click(tick());
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "Error: Ada's dietary requirements were changed while this page was open. Please check them. Your changes aren't saved yet. Please save again.",
      ),
    );
    expect(onReread).toHaveBeenCalledTimes(1);
    expect(songOf("Ada").value).toBe("Vogue");
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    expect(bodyOf(fetched, 1).rsvps).toMatchObject([
      { dietaryPresets: ["nuts"], unchanged: { dietaryPresets: ["nuts"] } },
    ]);
  });

  it("with nothing changed here sends nothing, and says what it found", async () => {
    const fetched = serve();
    const same = openPage({ ...both, existingRsvps: [reply("ada")] });
    same.rereadGives([reply("ada")], [adaLamb]);
    save();
    await screen.findByText("Saved");
    same.unmount();

    const moved = openPage({ ...both, existingRsvps: [reply("ada")] });
    moved.rereadGives([reply("ada"), reply("bo")], [adaFish]);
    save();
    await waitFor(() => expect(alertText()).toContain("Bo's reply was changed to Attending"));
    expect(choice(card("Ada"), MEAL, "Barramundi").checked).toBe(true);
    moved.unmount();

    openPage({ ...both, existingRsvps: [reply("ada")] });
    save();
    await waitFor(() => expect(alertText()).toContain("Please try again."));
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([
    ["is lost", () => Promise.reject(new Error("net")), "Could not connect."],
    ["fails", () => Promise.resolve(json(502, {})), "Something went wrong."],
    ["cannot be read", () => Promise.resolve(new Response("<html>")), "Something went wrong."],
  ])("looks once for a save whose answer %s", async (_, answerWith, words) => {
    const spy = vi.fn(answerWith);
    vi.stubGlobal("fetch", spy);
    const landed = openPage({ existingRsvps: [reply("ada", "declined")] });
    landed.rereadGives([reply("ada")], []);
    says("Ada", "Attending");
    save();
    await screen.findByText("Saved");
    landed.unmount();

    const lost = openPage({ ...both, existingRsvps: [reply("ada"), reply("bo")] });
    lost.rereadGives([reply("ada"), reply("bo", "declined")], [adaLamb]);
    choose(card("Ada"), MEAL, "Barramundi");
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(alertText()).toContain(words));
    expect(alertText()).toContain("Bo's reply was changed to Not attending");
    expect(choice(card("Ada"), MEAL, "Barramundi").checked).toBe(true);
    expect(lost.onReread).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("drops what was given for a plus-one the open form now shows under another name", () => {
    const { update } = openPage({ members: [ada, pat] });
    says("Pat", "Attending");
    says("Ada", "Attending");
    choose(card("Pat"), MEAL, "Lamb");
    choose(card("Ada"), MEAL, "Lamb");
    fireEvent.click(within(card("Pat")).getByRole("checkbox", { name: "Vegan" }));
    fireEvent.click(tick());
    update({ members: [ada, { ...pat, firstName: "Quinn" }] });
    expect(tick().closest("label")?.textContent).not.toContain("Quinn");
    says("Quinn", "Attending");
    expect(
      (within(card("Quinn")).getByRole("checkbox", { name: "Vegan" }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(choice(card("Quinn"), MEAL, "Lamb").checked).toBe(false);
    choose(card("Quinn"), MEAL, "Lamb");
    expect(tick().checked).toBe(false);
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
  });
});

describe("a save that is refused", () => {
  const changed =
    "The questions have changed since you opened this. Please check your answers and save again.";
  const reload = "The questions have changed since you opened this. Please reload the page.";
  const notSaved = "Your answers couldn't be saved. Please reload the page and try again.";
  const tooMuch = "There is too much here to save at once. Please contact the couple.";

  it.each([
    [409, "question_changed", true, changed],
    [409, "question_changed", false, reload],
    [409, "something_new", true, "Something went wrong. Please try again."],
    [422, "answer_invalid", true, notSaved],
    [422, "consent_required", true, notSaved],
    [400, "too_many_answers", true, tooMuch],
    [413, "payload_too_large", true, tooMuch],
  ])("%i %s, with the invite read again: %s", async (status, code, read, words) => {
    serve(json(status, { error: code }));
    const onReread = vi.fn().mockResolvedValue(read ? { rsvps: [], answers: [] } : null);
    open({ onReread });
    says("Ada", "Attending");
    save();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(`Error: ${words}`));
    expect(onReread).toHaveBeenCalledTimes(
      code === "question_changed" || code === "answer_invalid" ? 1 : 0,
    );
  });

  it("keeps what was typed, and drops a choice that has gone", async () => {
    const fetched = serve(json(409, { error: "question_changed" }), json(200, { rsvps: [] }));
    const [questions, setQuestions] = createSignal([meal, song]);
    render(() => (
      <RsvpPanel
        event={event}
        members={[ada]}
        questions={questions()}
        apiUrl="https://api.test"
        onClose={() => {}}
        onReread={async () => {
          setQuestions([
            { ...meal, options: meal.options.slice(0, 1) },
            { ...song, rev: 2 },
          ]);
          return { rsvps: [], answers: [] };
        }}
      />
    ));
    says("Ada", "Attending");
    choose(card("Ada"), MEAL, "Barramundi");
    type(songOf("Ada"), "Vogue");
    const field = songOf("Ada");
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(alertText()).toContain(changed));
    expect(songOf("Ada")).toBe(field);
    expect(field.value).toBe("Vogue");
    expect(within(card("Ada")).queryByRole("radio", { name: "Barramundi" })).toBeNull();
    save();
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    expect(bodyOf(fetched, 1).answers).toEqual([
      { questionId: "song", guestId: "ada", rev: 2, textValue: "Vogue" },
    ]);
  });

  it("is refused on the page for text that hides something, beside its field", async () => {
    const fetched = serve();
    open({ members: [ada, bo] });
    says("Ada", "Attending");
    type(songOf("Ada"), "Vogue‮");
    expect(songOf("Ada").hasAttribute("aria-invalid")).toBe(false);
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(alertText()).toContain(`${SONG}: this answer has characters`));
    expect(songOf("Ada").getAttribute("aria-invalid")).toBe("true");
    expect(description(songOf("Ada"))).toContain("characters we can't store");
    expect(tick().hasAttribute("aria-invalid")).toBe(false);
    expect(fetched).not.toHaveBeenCalled();

    fireEvent.click(tick());
    says("Bo", "Attending");
    choose(card("Bo"), MEAL, "Lamb");
    expect(alertText()).toContain(`${SONG}: this answer has characters`);
    type(songOf("Ada"), "Vogue");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays open over an answer another device removed, showing what is on file", async () => {
    const fetched = serve(json(200, { rsvps: [reply("ada")], answers: [adaLamb] }));
    const onClose = vi.fn();
    const [answers, setAnswers] = createSignal<unknown>([adaLamb, busYes]);
    render(() => (
      <RsvpPanel
        event={event}
        members={[ada]}
        questions={[meal, bus]}
        existingRsvps={[reply("ada")]}
        answers={answers()}
        apiUrl="https://api.test"
        onClose={onClose}
        onSubmitted={(_rows, now) => setAnswers(now)}
      />
    ));
    choose(household(), BUS, "No");
    fireEvent.click(tick());
    save();
    await waitFor(() =>
      expect(alertText()).toContain(
        `${BUS}: this answer was removed while this page was open. Please add it again.`,
      ),
    );
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(choice(household(), BUS, "Yes").checked).toBe(false);
    expect(choice(household(), BUS, "No").checked).toBe(false);
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("focus on the form", () => {
  it("goes to the question's first control when its answer is cleared", () => {
    open({ existingRsvps: [reply("ada")], answers: [adaLamb] });
    fireEvent.click(clearing(card("Ada"), MEAL));
    expect(document.activeElement).toBe(choice(card("Ada"), MEAL, "Lamb"));
    expect(within(card("Ada")).queryByRole("button", { name: /^Clear/ })).toBeNull();

    type(songOf("Ada"), "Vogue");
    fireEvent.click(clearing(card("Ada"), SONG));
    expect(songOf("Ada").value).toBe("");
    expect(document.activeElement).toBe(songOf("Ada"));
  });

  it("stays in the field a refused save was sent from, with nothing disabled meanwhile", async () => {
    let answerWith!: (response: Response) => void;
    const spy = vi.fn(
      (_url: string, _init: RequestInit) =>
        new Promise<Response>((resolve) => (answerWith = resolve)),
    );
    vi.stubGlobal("fetch", spy);
    const sent = () => spy.mock.lastCall![1].body as string;
    open({ existingRsvps: [{ ...reply("ada"), dietary: "No nuts" }], answers: [adaSeat] });
    choose(card("Ada"), MEAL, "Lamb");
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" }));
    const needs = within(card("Ada")).getByRole("textbox", {
      name: /Anything else/i,
    }) as HTMLInputElement;
    const field = songOf("Ada");
    type(field, "Vogue");
    fireEvent.click(tick());
    expect(tick().checked).toBe(true);
    field.focus();
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy());

    expect(card("Ada").querySelectorAll(":disabled")).toHaveLength(0);
    expect(tick().disabled).toBe(false);
    expect(field.readOnly).toBe(true);
    choose(card("Ada"), MEAL, "Barramundi");
    fireEvent.click(within(card("Ada")).getByRole("checkbox", { name: "Vegan" }));
    fireEvent.click(tick());
    fireEvent.click(clearing(card("Ada"), MEAL));
    fireEvent.click(clearing(card("Ada"), SEAT));
    type(needs, "No nuts or eggs");
    says("Ada", "Not attending");
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(within(card("Ada")).getByText("By the window")).toBeTruthy();
    expect(
      (within(card("Ada")).getByRole("checkbox", { name: "Vegan" }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(tick().checked).toBe(true);

    field.focus();
    answerWith(json(500, {}));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(document.activeElement).toBe(field);
    expect(field.readOnly).toBe(false);
    save();
    expect(JSON.parse(sent()).rsvps).toMatchObject([
      { status: "attending", dietary: "No nuts", dietaryPresets: ["vegan"] },
    ]);
  });
});

describe("once RSVPs close", () => {
  const sharing = (what: string) =>
    `${what} on file are shared with the couple, their caterers and the venue. To change or remove any of it, ask the couple, or ask us: see our privacy notice (opens in a new tab).`;
  const sharedLine = () => screen.queryByText(/on file are shared with/)?.textContent;

  it("shows what is on file in words, with no way to clear it, and whom to ask", () => {
    open({
      closed: true,
      members: [ada, bo],
      existingRsvps: [{ ...reply("ada"), dietary: "No nuts" }, reply("bo", "declined", false)],
      answers: [adaDuck, adaSeat, busYes],
    });
    const mine = within(card("Ada"));
    expect(mine.getByText("Duck (no longer on offer)")).toBeTruthy();
    expect(mine.getByText("By the window")).toBeTruthy();
    expect(mine.queryByText(SONG)).toBeNull();
    expect(within(household()).getByText("Yes")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(Clear|Undo)/ })).toBeNull();
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(sharedLine()).toBe(sharing("Dietary requirements, meal choices and answers"));
    expect(screen.queryByText(/The couple can't see these/)).toBeNull();
    expect(screen.getByRole("link", { name: /privacy notice/ }).getAttribute("href")).toBe(
      "/privacy/",
    );
  });

  it.each([
    ["a guest's answers", "", [adaLamb], "Meal choices and answers"],
    ["the household's answers", "", [busYes], "Meal choices and answers"],
    ["dietary needs", "No nuts", [], "Dietary requirements"],
  ])("names %s as shared when nothing else is on file", (_, dietary, answers, what) => {
    open({ closed: true, existingRsvps: [{ ...reply("ada"), dietary }], answers });
    expect(sharedLine()).toBe(sharing(what));
    expect(screen.queryByText("For your household") === null).toBe(!answers.includes(busYes));
  });

  it("says a maybe's answers are not shown to the couple, and never that they are shared", () => {
    const answers = [adaLamb, { ...busYes, boolValue: false }];
    open({ closed: true, existingRsvps: [reply("ada", "maybe")], answers });
    expect(within(card("Ada")).getByText("Lamb")).toBeTruthy();
    expect(
      within(card("Ada")).getByText("The couple can't see these while this reply is undecided."),
    ).toBeTruthy();
    expect(within(household()).getByText("No")).toBeTruthy();
    expect(
      within(household()).getByText("The couple can't see these while nobody is coming."),
    ).toBeTruthy();
    expect(sharedLine()).toBeUndefined();
  });

  it("drops what was never saved when the deadline passes under the form", () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[ada]}
        questions={[meal, song]}
        existingRsvps={[reply("ada")]}
        answers={[adaLamb]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));
    choose(card("Ada"), MEAL, "Barramundi");
    type(songOf("Ada"), "Vogue");
    setClosed(true);
    flush();
    expect(within(card("Ada")).getByText("Lamb")).toBeTruthy();
    expect(within(card("Ada")).queryByText("Barramundi")).toBeNull();
    expect(within(card("Ada")).queryByText("Vogue")).toBeNull();
    setClosed(false);
    flush();
    expect(choice(card("Ada"), MEAL, "Lamb").checked).toBe(true);
    expect(songOf("Ada").value).toBe("");
    expect(screen.queryByText("For your household")).toBeNull();
  });
});

describe("the host preview", () => {
  it("asks the same questions, holds the same tick, and sends nothing", async () => {
    const fetched = serve();
    open({ preview: true });
    says("Ada", "Attending");
    choose(card("Ada"), MEAL, "Lamb");
    save();
    await waitFor(() => expect(alertText()).toContain("Please tick the box"));
    fireEvent.click(tick());
    save();
    await screen.findByText("Saved");
    expect(fetched).not.toHaveBeenCalled();
  });
});
