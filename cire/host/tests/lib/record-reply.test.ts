import { ORGANISER_PLUS_ONE_RSVP_ATTESTATION, ORGANISER_RSVP_ATTESTATION } from "@cire/dietary";
import { describe, expect, it } from "vitest";

import {
  giveAnswer,
  answerRows,
  type AskedQuestion,
  asksConsent,
  change,
  dietaryOf,
  type HeldAnswer,
  hiddenNote,
  land,
  landed,
  maybeNote,
  movedWords,
  openForm,
  type OpenedRow,
  refusalOf,
  removals,
  removalWords,
  type ReplyForm,
  type ReplyRead,
  savable,
  saveBody,
  statusOf,
  shortName,
  textFault,
  tick,
  unreadWords,
} from "../../src/lib/record-reply";

const MEAL: AskedQuestion = {
  id: "rqu_meal",
  kind: "meal",
  scope: "person",
  prompt: "Dinner?",
  rev: 4,
  options: [
    { id: "rqo_beef", label: "Beef" },
    { id: "rqo_fish", label: "Fish" },
  ],
};
const SONG: AskedQuestion = {
  id: "rqu_song",
  kind: "text",
  scope: "person",
  prompt: "A song?",
  rev: 2,
  options: [],
};
const BUS: AskedQuestion = {
  id: "rqu_bus",
  kind: "yes_no",
  scope: "household",
  prompt: "Bus?",
  rev: 1,
  options: [],
};

const held = (questionId: string, value: Partial<HeldAnswer>): HeldAnswer => ({
  questionId,
  guestId: questionId === "rqu_bus" ? null : "gst_ada",
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
  ...value,
});
const BEEF = held("rqu_meal", { optionId: "rqo_beef" });
const BY_BUS = held("rqu_bus", { boolValue: true });

const ADA: OpenedRow = {
  eventId: "evt_1",
  eventName: "Reception",
  guestId: "gst_ada",
  firstName: "Ada",
  lastName: "Sampleton",
  familyName: "Sampleton",
  plusOne: false,
  reply: { status: "attending", dietary: "", dietaryPresets: ["halal"] },
};
const PAT: OpenedRow = {
  ...ADA,
  guestId: "gst_pat",
  firstName: "Pat",
  lastName: "Lee",
  plusOne: true,
};

const read = (over: Partial<ReplyRead> = {}): ReplyRead => ({
  name: "Ada Sampleton",
  plusOne: false,
  reply: {
    status: "attending",
    dietary: "",
    dietaryPresets: ["halal"],
    consentSource: "guest",
  },
  canAsk: true,
  questions: [MEAL, SONG, BUS],
  answers: [],
  hidden: [],
  removedBy: { declined: ["dietary"], maybe: [] },
  basis: "basis-1",
  ...over,
});
const opened = (over: Partial<ReplyRead> = {}, row = ADA): ReplyForm =>
  land(openForm(row), read(over));
const patForm = (over: Partial<ReplyRead> = {}): ReplyForm =>
  opened({ name: "Pat Lee", plusOne: true, ...over }, PAT);

describe("the consent box", () => {
  it("asks for a new value: a meal, an answer, a dietary need", () => {
    expect(asksConsent(opened())).toBe(false);
    expect(asksConsent(giveAnswer(opened(), MEAL.id, "rqo_beef"))).toBe(true);
    expect(asksConsent(giveAnswer(opened(), BUS.id, "no"))).toBe(true);
    expect(asksConsent(change(opened(), { dietaryText: "No nuts" }))).toBe(true);
  });

  it("asks for none when an answer or a dietary need is only taken away", () => {
    const form = opened({ answers: [BEEF, BY_BUS] });
    expect(asksConsent(giveAnswer(giveAnswer(form, MEAL.id, null), BUS.id, null))).toBe(false);
    expect(asksConsent(change(form, { dietaryPresets: [] }))).toBe(false);
  });

  it("opens unticked over a reply that holds answers, and a tick stands for what was there", () => {
    const form = giveAnswer(opened({ answers: [BEEF] }), SONG.id, "Waterloo");
    expect(form.ticked).toBeNull();
    expect(tick(form, true).ticked).not.toBeNull();
    expect(tick(tick(form, true), false).ticked).toBeNull();
  });

  it("sends no consent over an unticked box", () => {
    const body = saveBody(giveAnswer(opened(), MEAL.id, "rqo_beef"));
    expect(body.answers).toHaveLength(1);
    expect(body).not.toHaveProperty("dietaryConsent");
    expect(body).not.toHaveProperty("dietaryAttestation");
  });

  it("unticks for a value given after it, and not for one taken away", () => {
    const form = tick(giveAnswer(giveAnswer(opened(), MEAL.id, "rqo_beef"), BUS.id, "yes"), true);
    expect(giveAnswer(form, MEAL.id, "rqo_fish").ticked).toBeNull();
    expect(change(form, { dietaryPresets: ["halal", "nuts"] }).ticked).toBeNull();
    expect(giveAnswer(form, BUS.id, null).ticked).not.toBeNull();
  });

  it("unticks when the read changes what a ticked save would store", () => {
    const form = tick(change(openForm(ADA), { dietaryPresets: ["halal", "nuts"] }), true);
    const reply = { ...read().reply!, dietary: "Coeliac" };
    expect(land(form, read()).ticked).not.toBeNull();
    expect(land(form, read({ reply })).ticked).toBeNull();
  });
});

describe("what a save sends", () => {
  it("sends only the answers given, changed or cleared, with the rev of each value", () => {
    const song = held(SONG.id, { textValue: "Waterloo" });
    const form = opened({ answers: [BEEF, song, BY_BUS] });
    expect(saveBody(form)).toEqual({ status: "attending", basis: "basis-1" });
    expect(saveBody(giveAnswer(form, MEAL.id, "rqo_beef"))).toEqual({
      status: "attending",
      basis: "basis-1",
    });
    const edited = giveAnswer(giveAnswer(form, MEAL.id, "rqo_fish"), SONG.id, "  ");
    expect(saveBody(tick(edited, true))).toEqual({
      status: "attending",
      basis: "basis-1",
      answers: [
        { questionId: MEAL.id, rev: 4, optionId: "rqo_fish" },
        { questionId: SONG.id, clear: true },
      ],
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
    });
  });

  it.each(["maybe", "declined"] as const)(
    "keeps a %s clear of the answers and dietary needs drafted before it, and brings them back",
    (status) => {
      const given = change(giveAnswer(opened(), MEAL.id, "rqo_beef"), { dietaryText: "No nuts" });
      const left = change(given, { status });
      expect(saveBody(left)).not.toHaveProperty("answers");
      expect("dietary" in saveBody(left)).toBe(status === "maybe");
      const back = change(left, { status: "attending" });
      expect(answerRows(back, "person")[0]?.value).toBe("rqo_beef");
      expect(dietaryOf(back).text).toBe("No nuts");
    },
  );

  it("sends a yes or a no as one, text without the space round it, and neither when put back", () => {
    const form = opened({ answers: [BY_BUS, held(SONG.id, { textValue: "Waterloo" })] });
    expect(saveBody(giveAnswer(form, BUS.id, "no")).answers).toEqual([
      { questionId: BUS.id, rev: 1, boolValue: false },
    ]);
    expect(saveBody(giveAnswer(opened(), BUS.id, "yes")).answers).toEqual([
      { questionId: BUS.id, rev: 1, boolValue: true },
    ]);
    expect(saveBody(giveAnswer(giveAnswer(form, BUS.id, "no"), BUS.id)).answers).toBeUndefined();
    expect(saveBody(giveAnswer(form, BUS.id, "yes")).answers).toBeUndefined();
    expect(saveBody(giveAnswer(form, SONG.id, " Waterloo ")).answers).toBeUndefined();
    expect(saveBody(change(form, { dietaryText: " No nuts " })).dietary).toBe("No nuts");
  });

  it("stops a typed answer the API would refuse, and names the question", () => {
    const typed = (words: string) => textFault(giveAnswer(opened(), SONG.id, words));
    expect(typed("Waterloo")).toBeNull();
    expect(typed("a".repeat(300))).toBeNull();
    expect(typed("a".repeat(301))).toEqual({
      questionId: SONG.id,
      text: "“⁨A song?⁩”: please keep this answer to 300 characters.",
    });
    for (const unstorable of ["Water\u200bloo", "\u3164"]) {
      expect(typed(unstorable)).toEqual({
        questionId: SONG.id,
        text: "“⁨A song?⁩”: this answer has characters we can't store. Please type it again.",
      });
    }
    expect(textFault(giveAnswer(opened(), MEAL.id, "rqo_beef"))).toBeNull();
  });

  it("sends a plus-one's name with every reply, and never a question of the household's", () => {
    const form = patForm({ answers: [BY_BUS] });
    expect(saveBody(form)).toEqual({
      status: "attending",
      basis: "basis-1",
      dietaryAttestedName: "Pat Lee",
    });
    expect(answerRows(form, "household")).toEqual([]);
    const mononym = openForm({ ...PAT, lastName: "" });
    expect(saveBody(mononym).dietaryAttestedName).toBe("Pat");
  });

  it("sends the RSVP attestation of the person the reply is about, never a dietary-only one", () => {
    const edited = (form: ReplyForm) =>
      saveBody(tick(change(form, { dietaryText: "No nuts" }), true)).dietaryAttestation;
    expect(edited(opened())).toBe(ORGANISER_RSVP_ATTESTATION.version);
    expect(edited(patForm())).toBe(ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version);
  });

  it("sends both halves of a dietary edit or neither", () => {
    const text = saveBody(change(opened(), { dietaryText: "No nuts" }));
    expect(text).toMatchObject({ dietary: "No nuts", dietaryPresets: ["halal"] });
    const picks = saveBody(change(opened(), { dietaryPresets: [] }));
    expect(picks).toMatchObject({ dietary: "", dietaryPresets: [] });
    const back = saveBody(change(opened(), { dietaryText: " ", dietaryPresets: ["halal"] }));
    expect(back).toEqual({ status: "attending", basis: "basis-1" });
  });
});

describe("the read under the drafts", () => {
  it("keeps what was typed, and lets every untouched part follow it", () => {
    const typed = change(openForm(ADA), { dietaryText: "No nuts" });
    const form = land(
      typed,
      read({
        reply: {
          status: "maybe",
          dietary: "Coeliac",
          dietaryPresets: ["gluten"],
          consentSource: "guest",
        },
      }),
    );
    expect(statusOf(form)).toBe("maybe");
    expect(dietaryOf(form)).toEqual({ text: "No nuts", presets: ["gluten"] });
    expect(saveBody(form).status).toBe("maybe");
  });

  it("shows every kind of answer on file as it was given", () => {
    const shown = (stored: HeldAnswer, scope: "person" | "household" = "person") =>
      answerRows(opened({ answers: [stored] }), scope).find(
        ({ questionId }) => questionId === stored.questionId,
      );
    expect(shown(BEEF)).toMatchObject({ value: "rqo_beef", held: true, cleared: false });
    expect(shown(held(SONG.id, { textValue: "Waterloo" }))).toMatchObject({ value: "Waterloo" });
    expect(shown(BY_BUS, "household")).toMatchObject({ value: "yes" });
    expect(shown(held(BUS.id, { boolValue: false }), "household")).toMatchObject({ value: "no" });
    expect(answerRows(opened(), "person")[0]).toMatchObject({ value: "", held: false });
  });

  it("shows an answer nobody is asked for any more in words, to clear and put back", () => {
    const gone = (value: Partial<HeldAnswer>) =>
      answerRows(
        opened({
          questions: [],
          answers: [held("rqu_old", { asked: false, prompt: "Old?", ...value })],
        }),
        "person",
      )[0];
    expect(gone({ textValue: "Waterloo" })).toMatchObject({
      prompt: "Old?",
      question: null,
      words: "Waterloo",
      held: true,
    });
    expect(gone({ boolValue: true })?.words).toBe("Yes");
    expect(gone({ boolValue: false })?.words).toBe("No");
    expect(gone({ optionId: "rqo_old", retiredLabel: "Lamb" })?.words).toBe("Lamb");
    expect(gone({ optionId: "rqo_old", retiredLabel: "Lamb", optionRetired: true })?.words).toBe(
      "Lamb (no longer on offer)",
    );
  });

  it("shows a guest who is not coming no answer of their own, and the household's in words", () => {
    const hotel: AskedQuestion = {
      ...MEAL,
      id: "rqu_hotel",
      kind: "single_choice",
      scope: "household",
    };
    const stored = held(hotel.id, { guestId: null, optionId: "rqo_fish" });
    const maybe = change(opened({ questions: [MEAL, hotel], answers: [BEEF, stored] }), {
      status: "maybe",
    });
    expect(answerRows(maybe, "person")).toEqual([]);
    expect(answerRows(maybe, "household")).toMatchObject([{ question: null, words: "Fish" }]);
  });

  it("tells an answer given from one cleared, or never there", () => {
    const given = giveAnswer(opened(), MEAL.id, "rqo_fish");
    expect(answerRows(given, "person")[0]).toMatchObject({ held: true, cleared: false });
    const blank = giveAnswer(opened(), MEAL.id, null);
    expect(answerRows(blank, "person")[0]).toMatchObject({
      value: "",
      held: false,
      cleared: false,
    });
    expect(saveBody(blank).answers).toBeUndefined();
  });

  it("asks for no tick over dietary needs a no will not keep", () => {
    const nuts = change(opened(), { status: "attending", dietaryText: "No nuts" });
    expect(asksConsent(nuts)).toBe(true);
    expect(asksConsent(change(nuts, { status: "declined" }))).toBe(false);
  });

  it("offers no control for a meal with no choice left, and shows the stored one", () => {
    const form = opened({ questions: [{ ...MEAL, options: [] }], answers: [BEEF] });
    expect(answerRows(form, "person")).toMatchObject([{ question: null, held: true }]);
    expect(answerRows(opened({ questions: [{ ...MEAL, options: [] }] }), "person")).toEqual([]);
  });

  it("keeps a clear only while there is still an answer to clear", () => {
    const cleared = giveAnswer(opened({ answers: [BEEF] }), MEAL.id, null);
    expect(saveBody(land(cleared, read({ answers: [BEEF] }))).answers).toEqual([
      { questionId: MEAL.id, clear: true },
    ]);
    expect(land(cleared, read()).answers.size).toBe(0);
    const song = held(SONG.id, { textValue: "Waterloo" });
    const typed = giveAnswer(opened(), SONG.id, "Mamma Mia");
    expect(land(typed, read({ questions: [MEAL], answers: [BEEF] })).answers.size).toBe(0);
    expect(land(typed, read({ questions: [MEAL], answers: [song] })).answers.size).toBe(1);
  });

  it("speaks of a member by the name they have now", () => {
    expect(shortName(opened())).toBe("Ada");
    expect(shortName(opened({ name: "Ida Sampleton" }))).toBe("Ida Sampleton");
  });

  it("drops a draft the questions no longer fit, and keeps the rest under the new rev", () => {
    const form = giveAnswer(giveAnswer(opened(), MEAL.id, "rqo_beef"), SONG.id, "Waterloo");
    const song = { ...SONG, rev: 3 };
    const next = land(form, read({ questions: [{ ...MEAL, options: [MEAL.options[1]!] }, song] }));
    expect(saveBody(next).answers).toEqual([
      { questionId: SONG.id, rev: 3, textValue: "Waterloo" },
    ]);
  });
});

describe("the confirmation", () => {
  const all = ["dietary", "meal", "answers", "household_answers"] as const;

  it("names each kind the list holds, and no other", () => {
    const form = opened();
    expect(removalWords(change(form, { status: "declined" }), all)).toBe(
      "Recording a no for Ada deletes their dietary requirements, meal choice and answers for Reception, and the household's answers. This cannot be undone.",
    );
    expect(removalWords(change(form, { status: "declined" }), ["meal"])).toBe(
      "Recording a no for Ada deletes their meal choice for Reception. This cannot be undone.",
    );
    expect(removalWords(change(patForm(), { status: "maybe" }), ["household_answers"])).toBe(
      "Recording a maybe for Pat deletes the household's answers for Reception. This cannot be undone.",
    );
  });

  it("asks for what the read says each status deletes, and nothing for a yes", () => {
    const removedBy = { declined: all, maybe: ["household_answers"] as const };
    const form = patForm({ removedBy, hidden: ["meal"] });
    expect(removals(form)).toEqual([]);
    expect(removals(change(form, { status: "declined" }))).toEqual(all);
    expect(removals(change(form, { status: "maybe" }))).toEqual(["household_answers"]);
    expect(saveBody(change(form, { status: "declined" }), all).confirmedRemoval).toEqual(all);
  });

  it("leaves out the household's answers only when the save clears every one by name", () => {
    const removedBy = { declined: ["household_answers"] as const, maybe: [] };
    const cleared = (hidden: ReplyRead["hidden"]) =>
      change(giveAnswer(opened({ answers: [BY_BUS], removedBy, hidden }), BUS.id, null), {
        status: "declined",
      });
    expect(removals(cleared([]))).toEqual([]);
    expect(saveBody(cleared([])).answers).toEqual([{ questionId: BUS.id, clear: true }]);
    expect(removals(cleared(["household_answers"]))).toEqual(["household_answers"]);

    const hotel: AskedQuestion = { ...SONG, id: "rqu_hotel", scope: "household" };
    const one = opened({
      questions: [BUS, hotel],
      answers: [BY_BUS, held(hotel.id, { guestId: null, textValue: "The Grand" })],
      removedBy: { declined: ["dietary", "household_answers"], maybe: [] },
    });
    const declined = change(giveAnswer(one, BUS.id, null), { status: "declined" });
    expect(removals(declined)).toEqual(["dietary", "household_answers"]);
    expect(removals(giveAnswer(declined, hotel.id, null))).toEqual(["dietary"]);
  });
});

describe("a form whose read failed", () => {
  it("saves a member's yes or maybe with dietary needs and no answer, and nothing else", () => {
    const form = tick(change(openForm(ADA), { dietaryText: "No nuts" }), true);
    expect(saveBody(form)).toEqual({
      status: "attending",
      dietary: "No nuts",
      dietaryPresets: ["halal"],
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
    });
    expect(savable(form)).toBe(true);
    expect(savable(change(form, { status: "maybe" }))).toBe(true);
    expect(savable(change(form, { status: "declined" }))).toBe(false);
    expect(savable(openForm(PAT))).toBe(false);
    expect(savable(change(openForm(PAT), { status: "maybe" }))).toBe(false);

    expect(unreadWords(form, null)).toBe(
      "The questions could not be loaded. You can still save a yes or a maybe, with dietary requirements.",
    );
    expect(unreadWords(change(form, { status: "declined" }), "No luck.")).toBe(
      "No luck. A no can only be saved once the questions have loaded.",
    );
    expect(unreadWords(openForm(PAT), null)).toBe(
      "The questions could not be loaded. A plus-one's reply can only be saved once the questions have loaded.",
    );
  });
});

describe("answers out of the host's sight", () => {
  it("says a maybe keeps the guest's own answers, seen or hidden, and only when there are any", () => {
    const maybe = (over: Partial<ReplyRead>) => change(opened(over), { status: "maybe" });
    expect(maybeNote(maybe({ hidden: ["meal", "answers"] }), true)).toBe(
      "Ada's own meal choice and answers stay on file, out of sight here until their reply is Attending. Record a no to delete them.",
    );
    expect(maybeNote(maybe({ answers: [BEEF] }), true)).toBe(
      "Ada's own meal choice stays on file, out of sight here until their reply is Attending. Record a no to delete it.",
    );
    expect(maybeNote(maybe({ answers: [BEEF, BY_BUS] }), false)).toMatch(
      / The household's answers go out of sight too\.$/,
    );
    expect(maybeNote(maybe({ hidden: ["household_answers"], answers: [BY_BUS] }), true)).toBe("");
    expect(maybeNote(maybe({ answers: [held(SONG.id, { textValue: "Waterloo" })] }), false)).toBe(
      "Ada's own answers stay on file, out of sight here until their reply is Attending. Record a no to delete them.",
    );
    expect(maybeNote(opened({ hidden: ["meal"] }), true)).toBe("");
    expect(maybeNote(change(openForm(ADA), { status: "maybe" }), false)).toBe("");
    const last = maybe({
      answers: [BEEF, BY_BUS],
      removedBy: { declined: [], maybe: ["household_answers"] },
    });
    expect(maybeNote(last, false)).not.toMatch(/household/);
  });

  it("says an answer is on file unseen beside the questions that would replace it", () => {
    const form = opened({ hidden: ["meal", "answers", "household_answers"] });
    expect(hiddenNote(form, "person")).toBe(
      "Ada already has a meal choice or answers on file that are not shown here. Anything you record now replaces them.",
    );
    expect(hiddenNote(form, "household")).toBe(
      "The Sampleton household already has answers on file that are not shown here. Anything you record now replaces them.",
    );
    expect(hiddenNote(opened({ hidden: ["meal"] }), "household")).toBe("");
    expect(hiddenNote(opened({ hidden: ["household_answers"] }), "person")).toBe("");
    expect(hiddenNote(opened({ hidden: ["answers"] }), "person")).toMatch(
      /^Ada already has answers on file that are not shown here\..* replaces them\.$/,
    );
    const asksNothing = opened({ questions: [], hidden: ["meal"], answers: [] });
    expect(hiddenNote(asksNothing, "person")).toBe("");
    expect(hiddenNote(openForm(ADA), "person")).toBe("");
    const old = held("rqu_old", { asked: false, prompt: "Old?", textValue: "Yes" });
    expect(hiddenNote(opened({ questions: [], hidden: ["meal"], answers: [old] }), "person")).toBe(
      "",
    );
  });
});

describe("a refused save", () => {
  it.each([
    [
      402,
      "payment_required",
      "Your plan no longer includes questions. You can clear answers, not add them.",
    ],
    [403, "read_only_role", "You don't have permission to record RSVPs."],
    [409, "plus_one_changed", "This plus-one's name has changed. Reload the page and try again."],
    [422, "dietary_attestation_outdated", "This page is out of date. Reload it and try again."],
    [429, "Too many requests", "Too many requests. Wait a minute and try again."],
    [500, "Internal error", "Could not save this RSVP. Please try again."],
  ])("answers %i %s with its own words", (status, error, text) => {
    expect(refusalOf(status, { error })).toEqual({ kind: "said", text });
  });

  it.each([
    [404, { error: "guest_not_found" }, { kind: "gone" }],
    [409, { error: "guest_not_invited_to_event" }, { kind: "gone" }],
    [409, { error: "question_changed" }, { kind: "questions" }],
    [422, { error: "answer_invalid" }, { kind: "questions" }],
    [422, { error: "consent_required" }, { kind: "consent" }],
    [409, { error: "reply_changed" }, { kind: "moved" }],
    [
      409,
      { error: "removal_unconfirmed", removes: ["meal" as const] },
      { kind: "unconfirmed", removes: ["meal"] },
    ],
  ])("reads %i %o as what to do next", (status, body, refusal) => {
    expect(refusalOf(status, body)).toMatchObject(refusal);
  });

  it("counts a refused save as landed only when everything it sent is what is stored", () => {
    const form = tick(
      giveAnswer(
        change(giveAnswer(opened({ answers: [BY_BUS] }), MEAL.id, "rqo_beef"), {
          dietaryText: "No nuts",
        }),
        BUS.id,
        null,
      ),
      true,
    );
    const body = saveBody(form);
    const reply = { ...read().reply!, dietary: "No nuts" };
    expect(landed(body, read({ reply, answers: [BEEF] }))).toBe(true);
    expect(landed(body, read({ answers: [BEEF] }))).toBe(false);
    expect(landed(body, read({ reply, answers: [] }))).toBe(false);
    expect(landed(body, read({ reply, answers: [BEEF, BY_BUS] }))).toBe(false);
    expect(landed(body, read({ reply, answers: [BEEF], hidden: ["household_answers"] }))).toBe(
      false,
    );
    expect(landed(body, read({ reply: { ...reply, status: "maybe" }, answers: [BEEF] }))).toBe(
      false,
    );
  });

  it("names what moved among the parts left alone, and never a hidden answer", () => {
    const before = change(opened({ answers: [BEEF, BY_BUS] }), { dietaryText: "No nuts" });
    const reply = { ...read().reply!, status: "maybe" as const, dietary: "Coeliac" };
    const bus = held(BUS.id, { boolValue: false });
    expect(movedWords(before, read({ reply, answers: [bus], hidden: ["meal"] }))).toBe(
      "The status and the answer to “⁨Bus?⁩” changed since you opened this. Check the reply and save again.",
    );
    const generic =
      "Something about this reply changed since you opened it. Please check it and save again.";
    expect(movedWords(before, read({ answers: [BY_BUS], hidden: ["meal"] }))).toBe(generic);

    const untouched = opened({ answers: [BEEF] });
    const fish = held(MEAL.id, { optionId: "rqo_fish" });
    const song = held(SONG.id, { textValue: "Waterloo" });
    expect(movedWords(untouched, read({ reply, answers: [fish, song] }))).toBe(
      "The status, the dietary requirements, the answer to “⁨Dinner?⁩” and the answer to “⁨A song?⁩” changed since you opened this. Check the reply and save again.",
    );
    const picks = { ...read().reply!, dietaryPresets: ["nuts"] };
    expect(movedWords(untouched, read({ reply: picks, answers: [BEEF] }))).toMatch(
      /^The dietary requirements changed/,
    );
    expect(movedWords(untouched, read({ reply: null, answers: [BEEF] }))).toMatch(
      /^The status and the dietary requirements changed/,
    );
    const drafted = change(giveAnswer(untouched, MEAL.id, "rqo_fish"), { status: "attending" });
    expect(movedWords(drafted, read({ reply: { ...picks, status: "maybe" } }))).toMatch(
      /^The dietary requirements changed/,
    );
    const picked = change(untouched, { dietaryPresets: ["halal", "dairy"] });
    expect(movedWords(picked, read({ reply: picks, answers: [BEEF] }))).toBe(generic);
    expect(movedWords(opened({ hidden: ["meal"] }), read({ answers: [BEEF] }))).toBe(generic);
    const old = held("rqu_old", { asked: false, prompt: "Old?", textValue: "Yes" });
    expect(movedWords(opened({ answers: [old] }), read({ questions: [] }))).toMatch(
      /^The answer to “⁨Old\?⁩” changed/,
    );
    const pat = { name: "Pat Lee", plusOne: true };
    expect(movedWords(patForm({ answers: [BY_BUS] }), read({ ...pat, answers: [bus] }))).toBe(
      generic,
    );
    expect(movedWords(patForm({ answers: [BEEF] }), read({ ...pat, answers: [fish] }))).toMatch(
      /^The answer to “⁨Dinner\?⁩” changed/,
    );
  });
});
