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
  tick,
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
  });
});
