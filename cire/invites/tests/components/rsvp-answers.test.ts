import { GUEST_RSVP_CONSENT, PLUS_ONE_RSVP_ATTESTATION } from "@cire/dietary";
import { describe, expect, it } from "vitest";

import {
  answerItems,
  answerKey,
  consentRefusal,
  consentWords,
  coverage,
  differsFromShown,
  householdRows,
  outOfStep,
  personRows,
  readAnswers,
  readQuestions,
  removesAnswersOf,
  removesHouseholdAnswers,
  shownRows,
  textFault,
  type AnswerForm,
  type AnswerRow,
  type Draft,
  type RsvpQuestion,
  type StoredAnswer,
} from "../../src/components/rsvp-answers";
import type { FamilyMember, RsvpSummary } from "../../src/components/types";
import { isValidClaimResponse, isValidRsvpSaveResponse } from "../../src/components/utils";

const EVENT = "evt-1";

const person = (guestId: string, firstName: string, plusOneOf: string | null = null) =>
  ({
    guestId,
    firstName,
    lastName: "Okafor",
    nickname: null,
    eventIds: [EVENT],
    plusOneOf,
  }) satisfies FamilyMember;

const ada = person("ada", "Ada");
const bo = person("bo", "Bo");
const pat = person("pat", "Pat", "ada");

const meal: RsvpQuestion = {
  id: "meal",
  kind: "meal",
  scope: "person",
  prompt: "What would you like to eat?",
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
  prompt: "Which song gets you dancing?",
  rev: 1,
  options: [],
};
const bus: RsvpQuestion = {
  id: "bus",
  kind: "yes_no",
  scope: "household",
  prompt: "Will you take the bus home?",
  rev: 2,
  options: [],
};

const stored = (questionId: string, guestId: string | null, over: Partial<StoredAnswer>) =>
  ({
    questionId,
    eventId: EVENT,
    guestId,
    optionId: null,
    textValue: null,
    boolValue: null,
    optionRetired: false,
    retiredLabel: null,
    asked: true,
    prompt: null,
    ...over,
  }) satisfies StoredAnswer;

const adaLamb = stored("meal", "ada", { optionId: "lamb" });
const busYes = stored("bus", null, { boolValue: true });
const adaRetired = stored("meal", "ada", {
  optionId: "duck",
  optionRetired: true,
  retiredLabel: "Duck",
});
const adaUnasked = stored("old", "ada", {
  textValue: "Window seat",
  asked: false,
  prompt: "Where would you like to sit?",
});

type Choices = Record<string, "attending" | "declined" | null>;

interface FormInput {
  members?: FamilyMember[];
  questions?: RsvpQuestion[];
  answers?: StoredAnswer[];
  drafts?: [questionId: string, guestId: string | null, draft: Draft][];
  choices?: Choices;
  onFile?: Record<string, RsvpSummary["status"]>;
  dietary?: string[];
  answeringAs?: string | null;
}

const form = (input: FormInput = {}): AnswerForm => ({
  members: input.members ?? [ada, bo],
  questions: input.questions ?? [meal, song, bus],
  answers: input.answers ?? [],
  drafts: new Map((input.drafts ?? []).map(([q, g, draft]) => [answerKey(q, g), draft])),
  choice: (id) => input.choices?.[id] ?? null,
  onFile: (id) => input.onFile?.[id],
  hasDietary: (id) => input.dietary?.includes(id) === true,
  answeringAs: input.answeringAs ?? null,
});

const pick = (value: string): Draft => ({ kind: "meal", value });
const say = (value: string): Draft => ({ kind: "text", value });
const yesNo = (value: string): Draft => ({ kind: "yes_no", value });

const ids = (rows: readonly AnswerRow[]) => rows.map((row) => row.questionId);
const names = (f: AnswerForm) => {
  const { own, plusOnes } = coverage(f);
  return { own: own.map((m) => m.firstName), plusOnes: plusOnes.map((m) => m.firstName) };
};
const sent = (f: AnswerForm) => answerItems(f, coverage(f));

describe("reading the payload", () => {
  it.each([
    ["nothing", undefined],
    ["null", null],
    ["text", "nope"],
    ["an object", { id: "meal" }],
  ])("reads %s as no question and no answer", (_, value) => {
    expect(readQuestions({ questions: value })).toEqual([]);
    expect(readAnswers(value)).toEqual([]);
  });

  it("drops a question it cannot draw and keeps the rest", () => {
    const questions = [
      null,
      { ...meal, id: 7 },
      { ...meal, id: "a", kind: "upload" },
      { ...meal, id: "b", scope: "table" },
      { ...meal, id: "c", prompt: "  " },
      { ...meal, id: "d", rev: "3" },
      { ...meal, id: "e", options: "lamb" },
      meal,
      { ...meal, prompt: "The same question twice" },
      { ...song, options: undefined },
    ];
    expect(readQuestions({ questions })).toEqual([meal, song]);
  });

  it("drops a malformed or repeated option and keeps its question", () => {
    const options = [
      null,
      { id: "x" },
      { id: "y", label: " " },
      { id: 7, label: "Duck" },
      ...meal.options,
      { id: "lamb", label: "Lamb again" },
    ];
    expect(readQuestions({ questions: [{ ...meal, options }] })).toEqual([meal]);
  });

  it("drops an answer it cannot show in words and keeps the rest", () => {
    const answers = [
      null,
      { ...adaLamb, questionId: 1 },
      { ...adaLamb, eventId: 2 },
      { ...adaLamb, guestId: 4 },
      { ...adaLamb, optionId: null },
      { ...adaLamb, optionId: 5 },
      { ...adaLamb, optionId: null, textValue: 5 },
      { ...adaLamb, textValue: "Two values" },
      { ...busYes, boolValue: "yes" },
      { ...adaRetired, retiredLabel: undefined },
      { ...adaUnasked, prompt: undefined },
      { ...adaUnasked, textValue: null, optionId: "lamb" },
      { ...adaLamb, asked: "yes" },
      busYes,
      { ...busYes, boolValue: false },
    ];
    expect(readAnswers(answers)).toEqual([busYes]);
  });

  it("reads each kind of answer as the API sends it, its absent fields as null", () => {
    const wire = ({ retiredLabel, prompt, ...answer }: StoredAnswer) => ({
      ...answer,
      ...(retiredLabel === null ? {} : { retiredLabel }),
      ...(prompt === null ? {} : { prompt }),
    });
    const all = [adaLamb, busYes, adaRetired, adaUnasked];
    expect(readAnswers([adaLamb, busYes].map(wire))).toEqual([adaLamb, busYes]);
    expect(readAnswers([adaRetired, adaUnasked].map(wire))).toEqual(all.slice(2));
  });

  it("never costs the invite or the save", () => {
    const claim = { publicId: "p", familyName: "Okafor", members: [], rsvps: [] };
    const event = {
      id: EVENT,
      name: "Dinner",
      startAt: "2027-01-01T18:00:00Z",
      endAt: "2027-01-01T20:00:00Z",
      timezone: "UTC",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      questions: "broken",
    };
    expect(isValidClaimResponse({ ...claim, events: [event], answers: 12 })).toBe(true);
    expect(isValidRsvpSaveResponse({ rsvps: [], answers: { broken: true } })).toBe(true);
  });
});

describe("what is asked", () => {
  it("asks a person question of an attending guest alone, in the order sent", () => {
    const f = form({ choices: { ada: "attending", bo: "declined" }, questions: [song, bus, meal] });
    expect(shownRows(f).map((r) => [r.questionId, r.guestId])).toEqual([
      ["song", "ada"],
      ["meal", "ada"],
      ["bus", null],
    ]);
  });

  it("asks a household question only once somebody attends and one of its own has answered", () => {
    const shown = (choices: Choices) =>
      ids(householdRows(form({ members: [ada, bo, pat], choices })));
    expect(shown({})).toEqual([]);
    expect(shown({ ada: "declined" })).toEqual([]);
    expect(shown({ pat: "attending" })).toEqual([]);
    expect(shown({ ada: "declined", pat: "attending" })).toEqual(["bus"]);
    expect(shown({ ada: "attending" })).toEqual(["bus"]);
  });

  it("draws no group for a choice with nothing left to choose", () => {
    const empty: RsvpQuestion = { ...meal, options: [] };
    const questions: RsvpQuestion[] = [empty, { ...empty, id: "table", kind: "single_choice" }];
    expect(shownRows(form({ choices: { ada: "attending" }, questions }))).toEqual([]);
  });

  it("holds nothing and refuses nothing while every question is unanswered", () => {
    const f = form({ choices: { ada: "attending", bo: "attending" } });
    expect(names(f)).toEqual({ own: [], plusOnes: [] });
    expect(textFault(shownRows(f))).toBeNull();
    expect(sent(f)).toEqual([]);
  });
});

describe("whom the tick covers", () => {
  it("covers each attending person with dietary needs or an answer, and nobody else", () => {
    const f = form({
      members: [ada, bo, pat],
      choices: { ada: "attending", bo: "attending", pat: "attending" },
      dietary: ["ada"],
      drafts: [
        ["song", "bo", say("   ")],
        ["meal", "pat", pick("fish")],
      ],
    });
    expect(names(f)).toEqual({ own: ["Ada"], plusOnes: ["Pat"] });
  });

  it("covers a choice no longer on offer, and an answer to a question no longer asked", () => {
    const at = (answer: StoredAnswer) =>
      names(form({ choices: { ada: "attending" }, answers: [answer] })).own;
    expect(at(adaRetired)).toEqual(["Ada"]);
    expect(at(adaUnasked)).toEqual(["Ada"]);
  });

  it("stops covering a guest whose answers are cleared, or who says no", () => {
    const answers = [adaLamb];
    expect(names(form({ answers, choices: { ada: "attending" } })).own).toEqual(["Ada"]);
    const cleared = form({
      answers,
      choices: { ada: "attending" },
      drafts: [["meal", "ada", null]],
    });
    expect(names(cleared).own).toEqual([]);
    expect(names(form({ answers, choices: { ada: "declined" } })).own).toEqual([]);
  });

  it("takes one signer for a household answer given here, each of them someone who has answered", () => {
    const drafts: FormInput["drafts"] = [["bus", null, yesNo("yes")]];
    const signer = (input: FormInput) =>
      names(form({ members: [ada, bo, pat], drafts, ...input })).own;
    expect(signer({ choices: { pat: "attending", bo: "declined" } })).toEqual(["Bo"]);
    expect(signer({ choices: { ada: "declined", bo: "attending" } })).toEqual(["Bo"]);
    expect(signer({ choices: { ada: "attending", bo: "attending" }, dietary: ["bo"] })).toEqual([
      "Bo",
    ]);
    expect(signer({ choices: { ada: "declined", bo: "attending" }, answeringAs: "ada" })).toEqual([
      "Ada",
    ]);
    expect(signer({ choices: { bo: "attending" }, answeringAs: "ada" })).toEqual(["Bo"]);
    expect(signer({ choices: { ada: "attending" }, dietary: ["ada"] })).toEqual(["Ada"]);
  });

  it("asks nobody for a household answer left as it was", () => {
    const answers = [busYes];
    const untouched = form({ answers, choices: { ada: "declined", bo: "attending" } });
    expect(names(untouched).own).toEqual([]);
    const same = form({
      answers,
      choices: { bo: "attending" },
      drafts: [["bus", null, yesNo("yes")]],
    });
    expect(names(same).own).toEqual([]);
    expect(sent(same)).toEqual([]);
  });

  it("asks nobody for a household answer this save removes", () => {
    const f = form({
      answers: [busYes],
      choices: { ada: "declined", bo: "declined" },
      drafts: [["bus", null, yesNo("no")]],
    });
    expect(names(f).own).toEqual([]);
    expect(sent(f)).toEqual([]);
  });

  it("says the consent copies word for word, one sentence each", () => {
    expect(consentWords({ own: [ada, bo], plusOnes: [] })).toBe(
      GUEST_RSVP_CONSENT.text("Ada and Bo"),
    );
    expect(consentWords({ own: [ada], plusOnes: [pat] })).toBe(
      `${GUEST_RSVP_CONSENT.text("Ada")} ${PLUS_ONE_RSVP_ATTESTATION.added("Pat")}`,
    );
    expect(consentWords({ own: [], plusOnes: [pat] })).toBe(PLUS_ONE_RSVP_ATTESTATION.text("Pat"));
  });

  it("names everyone the box speaks of when it is left unticked", () => {
    expect(consentRefusal({ own: [ada, bo], plusOnes: [] })).toBe(
      "Please tick the box to let us store this for Ada and Bo, or clear it.",
    );
    expect(consentRefusal({ own: [ada], plusOnes: [pat] })).toBe(
      "Please tick the box to let us store this for Ada and to confirm that Pat agreed, or clear it.",
    );
    expect(consentRefusal({ own: [], plusOnes: [pat] })).toBe(
      "Please tick the box to confirm that Pat agreed to this being stored, or clear it.",
    );
  });
});

describe("what a save sends", () => {
  it("sends every answer on show for an attending guest, changed or not, with its rev", () => {
    const dessert: RsvpQuestion = { ...meal, id: "dessert", kind: "single_choice", rev: 5 };
    const f = form({
      questions: [meal, song, dessert],
      choices: { ada: "attending", bo: "attending" },
      answers: [adaLamb, stored("dessert", "ada", { optionId: "fish" })],
      drafts: [
        ["song", "ada", say("  Ｄａｎｃｅ  ")],
        ["meal", "bo", pick("fish")],
        ["dessert", "bo", { kind: "single_choice", value: "lamb" }],
      ],
    });
    expect(sent(f)).toEqual([
      { questionId: "meal", guestId: "ada", rev: 3, optionId: "lamb" },
      { questionId: "song", guestId: "ada", rev: 1, textValue: "Dance" },
      { questionId: "dessert", guestId: "ada", rev: 5, optionId: "fish" },
      { questionId: "meal", guestId: "bo", rev: 3, optionId: "fish" },
      { questionId: "dessert", guestId: "bo", rev: 5, optionId: "lamb" },
    ]);
  });

  it("sends a clear with no rev, and only for an answer on file", () => {
    const f = form({
      choices: { ada: "attending", bo: "attending" },
      answers: [adaLamb, stored("song", "ada", { textValue: "Vogue" }), busYes],
      drafts: [
        ["meal", "ada", null],
        ["song", "ada", say("  ")],
        ["meal", "bo", null],
        ["bus", null, null],
      ],
    });
    expect(sent(f)).toEqual([
      { questionId: "meal", guestId: "ada", clear: true },
      { questionId: "song", guestId: "ada", clear: true },
      { questionId: "bus", clear: true },
    ]);
  });

  it("sends nothing for a guest who is not coming, typed or stored", () => {
    const f = form({
      choices: { ada: "declined", bo: "attending" },
      answers: [adaLamb, adaUnasked],
      drafts: [
        ["song", "ada", say("Vogue")],
        ["meal", "ada", null],
      ],
    });
    expect(sent(f)).toEqual([]);
  });

  it("sends a household answer as given, and an untouched one only under somebody's tick", () => {
    const answers = [busYes];
    const choices: Choices = { ada: "attending" };
    expect(sent(form({ answers, choices }))).toEqual([]);
    expect(sent(form({ answers, choices, dietary: ["ada"] }))).toEqual([
      { questionId: "bus", rev: 2, boolValue: true },
    ]);
    const busNo = { ...busYes, boolValue: false };
    expect(sent(form({ answers: [busNo], choices, dietary: ["ada"] }))).toEqual([
      { questionId: "bus", rev: 2, boolValue: false },
    ]);
    expect(householdRows(form({ answers: [busNo], choices }))).toMatchObject([{ value: "no" }]);
    expect(sent(form({ answers, choices, drafts: [["bus", null, yesNo("no")]] }))).toEqual([
      { questionId: "bus", rev: 2, boolValue: false },
    ]);
  });

  it("does not let a plus-one's tick alone carry the household's answer", () => {
    const f = form({
      members: [ada, pat],
      answers: [busYes],
      choices: { ada: "declined", pat: "attending" },
      drafts: [["meal", "pat", pick("fish")]],
    });
    expect(names(f)).toEqual({ own: [], plusOnes: ["Pat"] });
    expect(sent(f)).toEqual([{ questionId: "meal", guestId: "pat", rev: 3, optionId: "fish" }]);
  });

  it("only ever clears an answer to a question no longer asked", () => {
    const f = (drafts: FormInput["drafts"]) =>
      form({ questions: [], answers: [adaUnasked], choices: { ada: "attending" }, drafts });
    expect(sent(f([]))).toEqual([]);
    expect(sent(f([["old", "ada", say("Aisle")]]))).toEqual([]);
    expect(sent(f([["old", "ada", null]]))).toEqual([
      { questionId: "old", guestId: "ada", clear: true },
    ]);
  });
});

describe("a choice no longer on offer", () => {
  const at = (drafts: FormInput["drafts"] = []) =>
    form({ choices: { ada: "attending" }, answers: [adaRetired], questions: [meal], drafts });

  it("is not preselected, is named, and is kept by a save that leaves it", () => {
    const [row] = personRows(at(), "ada");
    expect(row).toMatchObject({ value: "", retired: "Duck", held: true, changed: false });
    expect(sent(at())).toEqual([{ questionId: "meal", guestId: "ada", rev: 3, optionId: "duck" }]);
  });

  it("gives way to a new choice, and can be cleared", () => {
    const chosen = at([["meal", "ada", pick("fish")]]);
    expect(personRows(chosen, "ada")[0]).toMatchObject({ value: "fish", retired: null });
    expect(sent(chosen)).toEqual([
      { questionId: "meal", guestId: "ada", rev: 3, optionId: "fish" },
    ]);
    expect(sent(at([["meal", "ada", null]]))).toEqual([
      { questionId: "meal", guestId: "ada", clear: true },
    ]);
  });

  it("can still be cleared when its question has no choice left", () => {
    const f = (drafts: FormInput["drafts"]) =>
      form({
        choices: { ada: "attending" },
        answers: [adaRetired],
        questions: [{ ...meal, options: [] }],
        drafts,
      });
    expect(personRows(f([]), "ada")).toMatchObject([
      { question: null, words: "Duck (no longer on offer)", held: true },
    ]);
    expect(sent(f([["meal", "ada", null]]))).toEqual([
      { questionId: "meal", guestId: "ada", clear: true },
    ]);
  });
});

describe("an answer to a question no longer asked", () => {
  it("shows its own words, with nothing to change", () => {
    const [row] = personRows(form({ questions: [], answers: [adaUnasked] }), "ada");
    expect(row).toMatchObject({
      prompt: "Where would you like to sit?",
      words: "Window seat",
      question: null,
      cleared: false,
    });
  });

  it("draws once while the page still holds its question", () => {
    const answers = [{ ...adaLamb, asked: false, prompt: meal.prompt, retiredLabel: "Lamb" }];
    const rows = personRows(form({ answers, questions: [meal] }), "ada");
    expect(rows).toMatchObject([{ questionId: "meal", question: null, words: "Lamb" }]);
  });

  it("is neither drawn nor counted when the page has no question for a live answer", () => {
    const f = form({ answers: [adaLamb], questions: [song], choices: { ada: "attending" } });
    expect(ids(personRows(f, "ada"))).toEqual(["song"]);
    expect(names(f).own).toEqual([]);
    expect(sent(f)).toEqual([]);
  });

  it("is not read as an answer to a question of another kind", () => {
    const f = form({
      answers: [{ ...adaLamb, optionId: null, textValue: "lamb" }],
      questions: [meal],
      choices: { ada: "attending" },
    });
    expect(personRows(f, "ada")).toMatchObject([{ value: "", held: false, stored: null }]);
    const swapped = form({
      answers: [
        { ...adaLamb, questionId: "song" },
        { ...adaLamb, guestId: "bo", optionId: "duck" },
        { ...busYes, boolValue: null, textValue: "Yes" },
      ],
      questions: [meal, song, bus],
      choices: { ada: "attending", bo: "attending" },
      drafts: [["meal", "ada", say("lamb")]],
    });
    expect(shownRows(swapped).map((r) => [r.questionId, r.held])).toEqual([
      ["meal", false],
      ["song", false],
      ["meal", false],
      ["song", false],
      ["bus", false],
    ]);
  });
});

describe("a no", () => {
  it("says so for a guest with an answer on file, and for nobody else", () => {
    const f = form({
      answers: [adaLamb],
      choices: { ada: "declined", bo: "declined" },
      drafts: [["meal", "bo", pick("fish")]],
    });
    expect([removesAnswersOf(f, "ada"), removesAnswersOf(f, "bo")]).toEqual([true, false]);
    const yes = form({ answers: [adaLamb], choices: { ada: "attending" } });
    expect(removesAnswersOf(yes, "ada")).toBe(false);
  });

  it("brings the stored answers back when the guest turns it into a yes", () => {
    const drafts: FormInput["drafts"] = [["song", "ada", say("Vogue")]];
    const f = form({ answers: [adaLamb], choices: { ada: "attending" }, drafts });
    expect(personRows(f, "ada").map((r) => r.value)).toEqual(["lamb", "Vogue"]);
  });

  it("removes the household's answers once nobody of it may come, plus-ones counted by coming", () => {
    const removes = (input: FormInput) =>
      removesHouseholdAnswers(form({ members: [ada, bo, pat], answers: [busYes], ...input }));
    expect(removes({ choices: { ada: "declined", bo: "declined" } })).toBe(true);
    expect(removes({ choices: { ada: "declined" }, onFile: { bo: "declined" } })).toBe(true);
    expect(removes({ choices: { ada: "declined" } })).toBe(false);
    expect(removes({ choices: { ada: "declined" }, onFile: { bo: "maybe" } })).toBe(false);
    const all: Choices = { ada: "declined", bo: "declined" };
    expect(removes({ choices: { ...all, pat: "attending" } })).toBe(false);
    expect(removes({ choices: all, onFile: { pat: "attending" } })).toBe(false);
    expect(removes({ choices: all, onFile: { pat: "maybe" } })).toBe(true);
    expect(removes({ choices: { ...all, pat: "declined" }, onFile: { pat: "attending" } })).toBe(
      true,
    );
    expect(removes({ choices: all, answers: [adaLamb] })).toBe(false);
  });

  it("leaves a household answer nobody can change now on show, with its Clear", () => {
    const f = (drafts: FormInput["drafts"]) =>
      form({ answers: [busYes], choices: { ada: "declined" }, drafts });
    expect(householdRows(f([["bus", null, yesNo("no")]]))).toMatchObject([
      { question: null, words: "Yes", cleared: false },
    ]);
    expect(sent(f([["bus", null, yesNo("no")]]))).toEqual([]);
    expect(sent(f([["bus", null, null]]))).toEqual([{ questionId: "bus", clear: true }]);
  });
});

describe("text that may not be stored", () => {
  const fault = (value: string, members = [ada], by = "ada", choices: Choices = {}) =>
    textFault(
      shownRows(
        form({
          members,
          questions: [song],
          choices: { ada: "attending", bo: "attending", ...choices },
          drafts: [["song", by, say(value)]],
        }),
      ),
    );

  it.each([
    ["a direction override", "Vogue‮"],
    ["a line break", "Vogue\nagain"],
    ["only a joiner", "‍"],
    ["a letter that draws blank", "ㅤ"],
  ])("refuses %s by naming the question", (_, value) => {
    expect(fault(value)).toEqual({
      key: answerKey("song", "ada"),
      words:
        "Which song gets you dancing?: this answer has characters we can't store. Please type it again.",
    });
  });

  it("measures the limit on the folded text", () => {
    expect(fault("a".repeat(300))).toBeNull();
    expect(fault(`  ${"a".repeat(300)}  `)).toBeNull();
    expect(fault("a".repeat(301))?.words).toBe(
      "Which song gets you dancing?: please keep this answer to 300 characters.",
    );
    expect(fault("ﬁ".repeat(151))?.words).toContain("300 characters");
  });

  it("says whose answer it is when two people are asked", () => {
    expect(fault("a".repeat(301), [ada, bo], "bo")?.words).toBe(
      "Which song gets you dancing? (Bo): please keep this answer to 300 characters.",
    );
    expect(fault("a".repeat(301), [ada, bo], "bo", { ada: "declined" })?.words).toBe(
      "Which song gets you dancing?: please keep this answer to 300 characters.",
    );
  });
});

describe("a save's answers against what was on show", () => {
  const before = (input: FormInput = {}) =>
    shownRows(
      form({
        members: [ada],
        choices: { ada: "attending" },
        questions: [meal, bus],
        answers: [adaLamb, busYes],
        ...input,
      }),
    );

  it("finds nothing to say when they agree", () => {
    expect(differsFromShown(before(), [adaLamb, busYes])).toBeNull();
    const text = before({ questions: [song], answers: [], drafts: [["song", "ada", say(" Ｖ ")]] });
    expect(differsFromShown(text, [stored("song", "ada", { textValue: "V" })])).toBeNull();
  });

  it("names an answer another device removed", () => {
    expect(differsFromShown(before(), [adaLamb])).toBe(
      "Will you take the bus home?: this answer was removed while this page was open. Please add it again.",
    );
  });

  it("expects no answer this form cleared", () => {
    const rows = before({ drafts: [["meal", "ada", null]] });
    expect(differsFromShown(rows, [busYes])).toBeNull();
  });

  it("names an answer another device changed or gave", () => {
    const words =
      "Will you take the bus home?: this answer was changed while this page was open. Please check it.";
    expect(differsFromShown(before(), [adaLamb, { ...busYes, boolValue: false }])).toBe(words);
    expect(differsFromShown(before({ answers: [adaLamb] }), [adaLamb, busYes])).toBe(words);
  });

  it("names every one of them, and whose each is", () => {
    const rows = before({ members: [ada, bo], choices: { ada: "attending", bo: "attending" } });
    expect(differsFromShown(rows, [])).toBe(
      "What would you like to eat? (Ada): this answer was removed while this page was open. Please add it again. Will you take the bus home?: this answer was removed while this page was open. Please add it again.",
    );
  });
});

describe("whether the page's questions are out of step with the answers", () => {
  it.each([
    ["an answer to a question the page lacks", [song], [adaLamb], true],
    ["a choice the page does not offer", [{ ...meal, options: [] }], [adaLamb], true],
    ["a retired question the page still asks", [meal], [{ ...adaLamb, asked: false }], true],
    [
      "a retired choice the page still offers",
      [meal],
      [{ ...adaLamb, optionRetired: true, retiredLabel: "Lamb" }],
      true,
    ],
    ["answers that all fit", [meal, bus], [adaLamb, busYes], false],
    ["a retired choice the page has dropped", [meal], [adaRetired], false],
    ["a retired question the page has dropped", [meal], [adaUnasked], false],
  ] as const)("%s", (_, questions, answers, expected) => {
    expect(outOfStep(questions, answers)).toBe(expected);
  });
});
