import { describe, expect, it } from "vitest";

import { answerSections, matchesPerson } from "../../src/lib/answer-sections";
import type { RsvpAnswersView as AnswersView, RsvpAnswerRow } from "../../src/lib/rsvp-answers-api";
import type { QuestionOption, RsvpQuestion } from "../../src/lib/rsvp-questions-api";

const option = (id: string, over: Partial<QuestionOption> = {}): QuestionOption => ({
  id,
  label: `${id}!`,
  sortOrder: 0,
  retired: false,
  chosen: false,
  shownCount: 0,
  ...over,
});
const question = (id: string, over: Partial<RsvpQuestion> = {}): RsvpQuestion => ({
  id,
  eventId: "evt_1",
  kind: "text",
  scope: "person",
  prompt: `${id}?`,
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 9,
  retiredSelections: 0,
  options: [],
  ...over,
});
const row = (questionId: string, over: Partial<RsvpAnswerRow> = {}): RsvpAnswerRow => ({
  questionId,
  guestId: "gst_ada",
  familyId: "fam_s",
  firstName: "Ada",
  lastName: "Sampleton",
  familyName: "Sampleton",
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  answeredBy: "guest",
  ...over,
});
const PAT = { guestId: "gst_pat", firstName: "Pat", lastName: "Lee", familyName: "Sampleton" };
const CY = { guestId: "gst_cy", firstName: "Cy", lastName: "", familyName: "Okoro" };

const DINNER = question("dinner", {
  kind: "meal",
  options: [option("lamb"), option("pie"), option("fish", { retired: true })],
});
const BUS = question("bus", { kind: "yes_no", scope: "household" });
const SONG = question("song");
const HOTEL = question("hotel", { retired: true });

const MEAL = {
  questionId: "dinner",
  attending: 3,
  confirmed: [
    { optionId: "lamb", label: "lamb!", count: 1 },
    { optionId: "pie", label: "pie!", count: 0 },
  ],
  needsReview: [{ ...PAT, optionId: "fish", label: "fish!" }],
  noChoice: [CY],
};
const view = (over: Partial<AnswersView> = {}): AnswersView => ({
  answers: [row("dinner", { optionId: "lamb" })],
  complete: true,
  meal: MEAL,
  ...over,
});
const ids = (sections: readonly { question: RsvpQuestion }[]) =>
  sections.map((section) => section.question.id);

describe("a couple's answers, joined to the questions they were given to", () => {
  it("draws the live meal once, in its own section", () => {
    const joined = answerSections([DINNER, SONG], view());
    expect(joined.meal?.question?.id).toBe("dinner");
    expect(ids(joined.asked)).toEqual(["song"]);
    expect(joined.agrees).toBe(true);
  });

  it.each([
    ["retired since", [question("dinner", { ...DINNER, retired: true }), SONG]],
    [
      "replaced since",
      [question("dinner", { ...DINNER, retired: true }), question("tea", { kind: "meal" })],
    ],
    ["not in the list yet", [SONG]],
  ])(
    "says the reads disagree, and lists the meal nowhere else, when it is %s",
    (_when, questions) => {
      const joined = answerSections(questions, view());
      expect(joined.agrees).toBe(false);
      expect([...ids(joined.asked), ...ids(joined.retired)]).not.toContain("dinner");
      expect(joined.meal?.attending).toBe(3);
    },
  );

  it("says the reads disagree when the list asks a meal the answers do not know", () => {
    expect(answerSections([DINNER], view({ answers: [], meal: null })).agrees).toBe(false);
  });

  it("leaves out an answer whose question or choice it has no words for", () => {
    const answers = [
      row("dinner", { optionId: "lamb" }),
      row("mystery", { textValue: "x" }),
      row("car", { optionId: "rqo_unknown" }),
    ];
    const car = question("car", { kind: "single_choice", options: [option("van")] });
    const joined = answerSections([DINNER, car], view({ answers }));
    expect(joined.agrees).toBe(false);
    expect(JSON.stringify(joined)).not.toContain("rqo_unknown");
    expect(ids(joined.asked)).toEqual(["car"]);
    expect(joined.asked[0]?.total).toBe(0);
  });

  it("keeps a removed choice apart from the ones on offer, the answer's own word winning", () => {
    const car = question("car", { kind: "single_choice", options: [option("van"), option("bus")] });
    const answers = [
      row("dinner", { optionId: "lamb" }),
      row("car", { optionId: "bus", optionRetired: true }),
    ];
    const [section] = answerSections([DINNER, car], view({ answers })).asked;
    expect(section?.choices?.map(({ label, count, removed }) => [label, count, removed])).toEqual([
      ["van!", 0, false],
      ["bus!", 1, true],
    ]);
  });

  it("lists a removed choice only where someone chose it, and a retired question's likewise", () => {
    const car = question("car", {
      kind: "single_choice",
      options: [
        option("van"),
        { ...option("tram"), retired: true },
        { ...option("bus"), retired: true },
      ],
    });
    const inn = question("inn", {
      kind: "single_choice",
      retired: true,
      options: [option("east"), option("west")],
    });
    const answers = [
      row("dinner", { optionId: "lamb" }),
      row("car", { optionId: "bus", optionRetired: false }),
      row("inn", { optionId: "west" }),
    ];
    const joined = answerSections([DINNER, car, inn], view({ answers }));
    const drawn = [joined.asked[0], joined.retired[0]].map((section) =>
      section?.choices?.map(({ label, count, removed }) => [label, count, removed]),
    );
    expect(drawn).toEqual([
      [
        ["van!", 0, false],
        ["bus!", 1, false],
      ],
      [["west!", 1, false]],
    ]);
  });

  it("names a household answer by its household, and offers no guest to edit", () => {
    const answers = [
      row("dinner", { optionId: "lamb" }),
      row("bus", { guestId: null, firstName: null, lastName: null, boolValue: true }),
    ];
    const [section] = answerSections([DINNER, BUS], view({ answers })).asked;
    const person = section?.choices?.[0]?.people[0];
    expect(person).toMatchObject({ name: "Sampleton", aside: null, guestId: null });
  });

  it("puts a household's name beside a guest's unless the guest's holds it", () => {
    const meal = answerSections([DINNER], view()).meal;
    expect(meal?.chooseAgain[0]).toMatchObject({ name: "Pat Lee", aside: "Sampleton" });
    expect(meal?.noChoice[0]).toMatchObject({ name: "Cy", aside: "Okoro" });
    expect(meal?.dishes[0]?.people[0]).toMatchObject({ name: "Ada Sampleton", aside: null });
  });

  it("counts a no as an answer", () => {
    const answers = [row("dinner", { optionId: "lamb" }), row("bus", { boolValue: false })];
    const [section] = answerSections([DINNER, BUS], view({ answers })).asked;
    expect(section?.total).toBe(1);
    expect(section?.choices?.map(({ label, count }) => [label, count])).toEqual([
      ["Yes", 0],
      ["No", 1],
    ]);
  });

  it("keeps the couple's order, and lists a retired question only where it has answers", () => {
    const answers = [
      row("dinner", { optionId: "lamb" }),
      row("hotel", { textValue: "Two nights" }),
      row("song", { textValue: "Stars" }),
    ];
    const joined = answerSections(
      [BUS, DINNER, SONG, HOTEL, question("gone", { retired: true })],
      view({ answers }),
    );
    expect(ids(joined.asked)).toEqual(["bus", "song"]);
    expect(ids(joined.retired)).toEqual(["hotel"]);
    expect(joined.retired[0]?.texts?.[0]).toMatchObject({ text: "Two nights" });
  });

  it("shows a dish nobody chose, at none", () => {
    const meal = answerSections([DINNER], view()).meal;
    expect(meal?.dishes.map(({ label, count }) => [label, count])).toEqual([
      ["lamb!", 1],
      ["pie!", 0],
    ]);
  });

  it("says the reads disagree when a dish's names fall short of its count, unless the list was cut", () => {
    expect(answerSections([DINNER], view({ answers: [] })).agrees).toBe(false);
    expect(answerSections([DINNER], view({ answers: [], complete: false })).agrees).toBe(true);
  });

  it("finds a person by their own or their household's name, in any case and order", () => {
    const pat = answerSections([DINNER], view()).meal!.chooseAgain[0]!;
    expect(matchesPerson(pat, "lee PAT")).toBe(true);
    expect(matchesPerson(pat, "sample")).toBe(true);
    expect(matchesPerson(pat, "")).toBe(true);
    expect(matchesPerson(pat, "okoro")).toBe(false);
  });
});
