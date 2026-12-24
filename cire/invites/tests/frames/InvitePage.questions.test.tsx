import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { mockViewport } from "../../../ui/tests/test-support/viewport";
import AtelierInvitePage from "../../src/frames/atelier/InvitePage";
import ClassicInvitePage from "../../src/frames/classic/InvitePage";
import GalaInvitePage from "../../src/frames/gala/InvitePage";

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  Toaster: () => null,
}));

const EVENT = "evt-1";
const OTHER = "evt-2";
const MEAL = "What would you like to eat?";
const SONG = "Which song gets you dancing?";
const LUNCH = "Will you join us for lunch?";

const person = (guestId: string, firstName: string) => ({
  guestId,
  firstName,
  lastName: "Okafor",
  nickname: null,
  eventIds: [EVENT, OTHER],
  plusOneAllowed: false,
  plusOneOf: null,
});

const meal = {
  id: "meal",
  kind: "meal",
  scope: "person",
  prompt: MEAL,
  rev: 1,
  options: [
    { id: "lamb", label: "Lamb" },
    { id: "fish", label: "Barramundi" },
  ],
};
const song = { id: "song", kind: "text", scope: "person", prompt: SONG, rev: 1, options: [] };

const bus = { ...song, id: "bus", kind: "yes_no", scope: "household", prompt: "The bus home?" };

const lunch = { ...song, id: "lunch", prompt: LUNCH };

const adaLamb = {
  questionId: "meal",
  eventId: EVENT,
  guestId: "ada",
  optionId: "lamb",
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
};

const adaReply = {
  guestId: "ada",
  eventId: EVENT,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
};

const dinner = {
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
  sortOrder: 1,
  imageUrl: null,
};

const invite = (over: object = {}, questions: unknown = [meal, song]) => ({
  publicId: "OKAFOR-OAK-AB12",
  familyName: "Okafor",
  member: { guestId: "ada" },
  members: [person("ada", "Ada"), person("bo", "Bo")],
  events: [
    { ...dinner, id: OTHER, name: "Brunch", sortOrder: 0, questions: [lunch] },
    { ...dinner, questions },
  ],
  rsvps: [adaReply],
  answers: [adaLamb],
  ...over,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type Reply = Response | Promise<Response>;

const later = () => {
  let land!: (response: Response) => void;
  const reply = new Promise<Response>((resolve) => (land = resolve));
  return { reply, land };
};

function serve(sessions: Reply[], saves: Reply[]) {
  const calls = {
    sessions: 0,
    signals: [] as AbortSignal[],
    saves: [] as Record<string, unknown>[],
  };
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/claim/session")) {
      calls.sessions += 1;
      if (init?.signal) calls.signals.push(init.signal);
      return Promise.resolve(sessions.shift() ?? json(500, {}));
    }
    if (url.endsWith("/api/rsvp")) {
      calls.saves.push(JSON.parse(init!.body as string) as Record<string, unknown>);
      return Promise.resolve(saves.shift() ?? json(500, {}));
    }
    return Promise.resolve(json(404, {}));
  });
  return calls;
}

function card(name: string): HTMLElement {
  const dialog = document.querySelector("dialog") as HTMLElement;
  const legend = [...dialog.querySelectorAll("legend")].find((l) =>
    (l.textContent ?? "").startsWith(`${name} `),
  );
  return legend!.closest("fieldset") as HTMLElement;
}
const radio = (name: string, option: string) =>
  within(card(name)).getByRole("radio", { name: option, hidden: true }) as HTMLInputElement;
const says = (name: string, words: string) =>
  fireEvent.click(within(card(name)).getByRole("button", { name: words, hidden: true }));
const tick = () =>
  screen.getByRole("checkbox", { name: /^I agree/, hidden: true }) as HTMLInputElement;
const save = () => fireEvent.click(document.querySelector("dialog button[type='submit']")!);
const songOf = (name: string, prompt = SONG) =>
  within(card(name)).getByRole("textbox", { name: prompt, hidden: true }) as HTMLInputElement;
const type = (el: HTMLInputElement, value: string) => fireEvent.input(el, { target: { value } });
const answering = (name: string) =>
  within(card(name))
    .getAllByRole("button", { name: /^(Not attending|Attending)$/, hidden: true })
    .find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
const alertText = () =>
  document.querySelector("dialog [role='alert']")?.textContent?.replace(/^Error: /, "");

beforeAll(async () => {
  await Promise.all([
    import("../../src/components/EventSheet"),
    import("../../src/components/EventCard"),
  ]);
}, 30_000);

describe.each([
  ["classic", ClassicInvitePage],
  ["gala", GalaInvitePage],
  ["atelier", AtelierInvitePage],
] as const)("the couple's questions on the %s invite", (_pack, InvitePage) => {
  let restoreViewport = () => {};
  beforeEach(() => {
    restoreViewport = mockViewport(false);
    document.cookie = "cire_claimed=1; Path=/";
  });
  afterEach(() => {
    cleanup();
    restoreViewport();
    vi.unstubAllGlobals();
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  });

  const respond = () => {
    const dinnerCard = document.querySelectorAll("[data-event-card]")[1] as HTMLElement;
    return within(dinnerCard).getByRole("button", { name: /^(Respond|RSVP given)/ });
  };
  async function reopen() {
    fireEvent.click(respond());
    await waitFor(() => expect(card("Ada")).toBeTruthy());
  }
  async function openForm() {
    render(() => <InvitePage apiUrl="https://api.test" siteUrl="https://i.test" slug="okafor" />);
    await screen.findByText("Dinner");
    await reopen();
  }
  const close = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  };
  async function saved() {
    await waitFor(() =>
      expect(document.querySelector("dialog button[type='submit']")?.textContent).toBe("Saved"),
    );
    await close();
  }

  it("keeps what was typed through a refresh, and drops the choice that has gone", async () => {
    const changed = { ...meal, rev: 2, options: [meal.options[0]] };
    const calls = serve(
      [json(200, invite()), json(200, invite({}, [changed, { ...song, rev: 4 }]))],
      [json(409, { error: "question_changed" }), json(200, {})],
    );
    await openForm();
    const form = document.querySelector("dialog form");
    fireEvent.click(radio("Ada", "Barramundi"));
    const field = songOf("Ada");
    type(field, "Vogue");
    says("Bo", "Attending");
    fireEvent.click(tick());
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "The questions have changed since you opened this. Please check your answers and save again.",
      ),
    );

    expect(document.querySelector("dialog form")).toBe(form);
    expect(songOf("Ada")).toBe(field);
    expect(field.value).toBe("Vogue");
    expect(
      within(card("Ada")).queryByRole("radio", { name: "Barramundi", hidden: true }),
    ).toBeNull();
    expect(screen.queryByRole("textbox", { name: LUNCH, hidden: true })).toBeNull();
    expect(answering("Bo")).toBe("Attending");
    save();
    await waitFor(() => expect(calls.saves).toHaveLength(2));
    expect(calls.saves[1]).toMatchObject({
      memberGuestId: "ada",
      answers: [{ questionId: "song", guestId: "ada", rev: 4, textValue: "Vogue" }],
    });
  });

  it("takes the questions, the answers and the replies from the invite it reads again, and nothing else", async () => {
    const boReply = { ...adaReply, guestId: "bo" };
    const byBo = { ...adaReply, submittedBy: { guestId: "bo", firstName: "Bo" } };
    const fresh = invite({
      member: { guestId: "bo" },
      members: [person("ada", "Adaeze"), person("bo", "Bo"), person("cy", "Cy")],
      rsvps: [
        { ...adaReply, eventId: OTHER },
        { ...boReply, status: "declined" },
        { ...byBo, consentCurrent: false },
        { ...adaReply, guestId: "cy" },
      ],
      answers: [{ ...adaLamb, optionId: "fish" }],
    });
    const calls = serve(
      [json(200, invite({ rsvps: [adaReply, boReply] })), json(200, fresh)],
      [json(409, { error: "reply_changed" }), json(200, {})],
    );
    await openForm();
    const eventCard = document.querySelectorAll("[data-event-card]")[1]!.firstElementChild;
    expect(tick().checked).toBe(true);
    type(songOf("Ada"), "Vogue");
    fireEvent.click(tick());
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        `Bo's reply was changed to Not attending while this page was open. Please check it. ${MEAL} (Ada): this answer was changed while this page was open. Please check it. Your changes aren't saved yet. Please save again.`,
      ),
    );

    expect(answering("Bo")).toBe("Not attending");
    expect(radio("Ada", "Barramundi").checked).toBe(true);
    expect(songOf("Ada").value).toBe("Vogue");
    expect(card("Ada").querySelector("legend")?.textContent).not.toContain("Adaeze");
    expect(card("Ada").querySelector("legend")?.textContent).toContain("Answered by Bo");
    expect(document.querySelectorAll("[data-event-card]")[1]!.firstElementChild).toBe(eventCard);
    save();
    await waitFor(() => expect(calls.saves).toHaveLength(2));
    expect(calls.saves[1]).toMatchObject({
      memberGuestId: "ada",
      rsvps: [{ guestId: "ada", status: "attending", dietaryConsent: true }],
    });
  });

  it.each([
    ["another household's comes back", () => json(200, invite({ publicId: "LEE-ELM-CD34" }))],
    ["the household is signed out", () => json(401, {})],
  ])("asks for a reload when %s as the invite is read again", async (_, again) => {
    serve([json(200, invite()), again()], [json(409, { error: "question_changed" })]);
    await openForm();
    says("Bo", "Attending");
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "The questions have changed since you opened this. Please reload the page.",
      ),
    );
  });

  const boReply = { ...adaReply, guestId: "bo", consentCurrent: false };
  const band = { ...song, id: "band", prompt: "Any requests for the band?" };
  const adaBand = { ...adaLamb, questionId: "band", optionId: null, textValue: "The Band" };
  const boSaved = (answers: unknown[]) => json(200, { rsvps: [adaReply, boReply], answers });

  it("reads the invite again after a save whose answers it cannot place, and shows the next form right", async () => {
    const answers = [adaLamb, adaBand];
    const calls = serve(
      [
        json(200, invite()),
        json(200, invite({ rsvps: [adaReply, boReply], answers }, [meal, band])),
      ],
      [boSaved(answers)],
    );
    await openForm();
    says("Bo", "Attending");
    save();
    await waitFor(() => expect(calls.sessions).toBe(2));
    await saved();
    await reopen();
    await waitFor(() => expect(songOf("Ada", band.prompt).value).toBe("The Band"));
    expect(within(card("Ada")).queryByText(SONG)).toBeNull();
  });

  it("reads it once for an answer of a kind it does not know, however many saves follow", async () => {
    const scale = { ...band, id: "scale", kind: "scale" };
    const given = { ...adaLamb, questionId: "scale" };
    const behind = () => json(200, invite({ rsvps: [adaReply, boReply] }, [meal, song, scale]));
    const boNo = { ...boReply, status: "declined" };
    const calls = serve(
      [json(200, invite()), behind(), behind(), behind()],
      [
        boSaved([adaLamb, given]),
        json(200, { rsvps: [adaReply, boNo], answers: [adaLamb, given] }),
        boSaved([adaLamb, { ...given, questionId: "another" }]),
      ],
    );
    await openForm();
    says("Bo", "Attending");
    save();
    await waitFor(() => expect(calls.sessions).toBe(2));
    await saved();
    await reopen();
    says("Bo", "Not attending");
    save();
    await saved();
    expect(calls.sessions).toBe(2);
    await reopen();
    says("Bo", "Attending");
    save();
    await waitFor(() => expect(calls.sessions).toBe(3));
  });

  it("stops an older read of the invite for a newer one, and neither is left waiting", async () => {
    const limit = vi.spyOn(globalThis, "setTimeout");
    const slow = later();
    const calls = serve(
      [json(200, invite()), slow.reply, json(200, invite({ rsvps: [adaReply, boReply] }))],
      [boSaved([adaLamb, adaBand]), json(409, { error: "reply_changed" })],
    );
    await openForm();
    says("Bo", "Attending");
    save();
    await waitFor(() => expect(calls.signals).toHaveLength(1));
    await saved();
    await reopen();
    says("Bo", "Not attending");
    save();
    await waitFor(() => expect(alertText()).toContain("Your changes aren't saved yet."));
    expect(calls.signals.map((signal) => signal.aborted)).toEqual([true, false]);
    const limits = limit.mock.calls.filter(([, ms]) => ms === 8000);
    expect(limits).toHaveLength(2);
    limit.mockRestore();
  });

  it("gives up a read of the invite that never answers", async () => {
    const calls = serve(
      [json(200, invite()), later().reply],
      [json(409, { error: "question_changed" })],
    );
    await openForm();
    const limit = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) => {
      if (ms === 8000) queueMicrotask(run);
      return 0;
    }) as typeof setTimeout);
    says("Bo", "Attending");
    save();
    await vi.waitFor(() => expect(calls.signals[0]?.aborted).toBe(true));
    limit.mockRestore();
  });

  it("lets a save that lands first win over a refresh asked for before it", async () => {
    const slow = later();
    const adaFish = { ...adaLamb, optionId: "fish" };
    const calls = serve(
      [json(200, invite()), slow.reply],
      [boSaved([adaLamb, adaBand]), boSaved([adaFish])],
    );
    await openForm();
    says("Bo", "Attending");
    save();
    await saved();
    await reopen();
    fireEvent.click(radio("Ada", "Barramundi"));
    fireEvent.click(tick());
    save();
    await saved();
    expect(calls.saves).toHaveLength(2);

    const stale = json(200, invite());
    const read = vi.spyOn(stale, "json");
    slow.land(stale);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await read.mock.results[0]!.value;
    await reopen();
    expect(radio("Ada", "Barramundi").checked).toBe(true);
    expect(answering("Bo")).toBe("Attending");
  });

  it("goes on with a save when the sheet closes, and shows what it left on file", async () => {
    const first = later();
    const calls = serve([json(200, invite())], [first.reply, boSaved([adaLamb])]);
    await openForm();
    says("Bo", "Attending");
    says("Ada", "Not attending");
    save();
    await close();
    await reopen();
    expect(answering("Bo")).toBeUndefined();
    type(songOf("Ada"), "Vogue");
    fireEvent.click(tick());
    save();
    expect(calls.saves).toHaveLength(1);

    first.land(
      json(200, {
        rsvps: [{ ...adaReply, status: "declined", consentCurrent: false }, boReply],
        answers: [],
      }),
    );
    await waitFor(() => expect(calls.saves).toHaveLength(2));
    expect(answering("Bo")).toBe("Attending");
  });

  it("finds out what became of a save whose answer was lost as the sheet closed", async () => {
    const lost = later();
    const now = invite({ rsvps: [{ ...adaReply, status: "declined" }, boReply], answers: [] });
    const calls = serve([json(200, invite()), json(200, now)], [lost.reply]);
    await openForm();
    says("Bo", "Attending");
    save();
    await close();
    lost.land(json(502, {}));
    await waitFor(() => expect(calls.sessions).toBe(2));
    await reopen();
    await waitFor(() =>
      expect([answering("Ada"), answering("Bo")]).toEqual(["Not attending", "Attending"]),
    );
    expect(calls.saves).toHaveLength(1);
  });

  const pat = { ...person("pat", "Pat"), plusOneOf: "ada" };
  it.each([
    ["takes what is given for a plus-one", "of the same name", [pat], true],
    ["keeps its own copy", "of another first name", [{ ...pat, firstName: "Quinn" }], false],
    ["keeps its own copy", "of another last name", [{ ...pat, lastName: "Lee" }], false],
    ["keeps its own copy", "who is not there", [], false],
  ])("%s %s on the invite it reads again", async (_does, _who, there, takes) => {
    const patReply = { ...adaReply, guestId: "pat", dietary: "No sesame" };
    const patFish = { ...adaLamb, guestId: "pat", optionId: "fish" };
    const members = [person("ada", "Ada"), pat, person("bo", "Bo")];
    const asked = [meal, song, bus];
    const before = { members, rsvps: [adaReply, patReply], answers: [adaLamb, patFish] };
    const busYes = {
      ...adaLamb,
      questionId: "bus",
      guestId: null,
      optionId: null,
      boolValue: true,
    };
    const now = {
      members: [members[0], ...there, members[2]],
      rsvps: [
        { ...adaReply, status: "declined" },
        { ...patReply, dietary: "Coeliac" },
      ],
      answers: [{ ...patFish, optionId: "lamb" }, busYes],
    };
    serve(
      [json(200, invite(before, asked)), json(200, invite(now, asked))],
      [json(409, { error: "reply_changed" })],
    );
    await openForm();
    says("Bo", "Attending");
    save();
    await waitFor(() => expect(answering("Ada")).toBe("Not attending"));
    const needs = within(card("Pat")).getByRole("textbox", {
      name: /Anything else/i,
      hidden: true,
    });
    expect((needs as HTMLInputElement).value).toBe(takes ? "Coeliac" : "No sesame");
    expect(radio("Pat", takes ? "Lamb" : "Barramundi").checked).toBe(true);
    expect(alertText()?.includes("Pat")).toBe(takes);
    const busGroup = screen.getByRole("radiogroup", { name: bus.prompt, hidden: true });
    const yes = within(busGroup).getByRole("radio", { name: "Yes", hidden: true });
    expect((yes as HTMLInputElement).checked).toBe(true);
  });
});
