import type { MealGuest, RsvpAnswerRow, RsvpAnswersView } from "./rsvp-answers-api";
import { termsMatcher } from "./rsvp-filter";
import type { RsvpQuestion } from "./rsvp-questions-api";

/** Someone who answered, or who has yet to: a guest, or a whole household. */
export interface AnswerPerson {
  key: string;
  /** Null for a household, which has no one reply to edit. */
  guestId: string | null;
  firstName: string;
  lastName: string;
  familyName: string;
  name: string;
  /** The household's name, unless `name` already holds it. */
  aside: string | null;
}

/** A choice and everyone who made it. */
export interface AnswerChoice {
  key: string;
  label: string;
  /** Every person who chose it, whatever a search shows. */
  count: number;
  /** Taken off the question since. */
  removed: boolean;
  people: readonly AnswerPerson[];
}

/** One question and what people said to it. */
export interface AnsweredQuestion {
  question: RsvpQuestion;
  total: number;
  /** Null for a question answered in words. */
  choices: readonly AnswerChoice[] | null;
  /** Null for a question answered by a choice. */
  texts: readonly (AnswerPerson & { text: string })[] | null;
}

/** The live meal and the guests coming, sorted by what they chose. */
export interface MealAnswers {
  /** Null when the list of questions does not hold it. */
  question: RsvpQuestion | null;
  attending: number;
  dishes: readonly AnswerChoice[];
  chooseAgain: readonly (AnswerPerson & { chose: string })[];
  noChoice: readonly AnswerPerson[];
}

/** One event's answers, ready to draw. */
export interface AnswerSections {
  meal: MealAnswers | null;
  /** What guests are asked now, in the couple's order, the live meal apart. */
  asked: readonly AnsweredQuestion[];
  /** Questions no longer asked that still have answers. */
  retired: readonly AnsweredQuestion[];
  /** False when the questions and the answers were read either side of a
   *  change, so the two do not describe the same moment. */
  agrees: boolean;
}

function personOf(guest: MealGuest): AnswerPerson {
  const { guestId, firstName, lastName, familyName } = guest;
  const name = `${firstName} ${lastName}`.trim();
  const holdsFamily = name.toLowerCase().includes(familyName.trim().toLowerCase());
  return {
    key: guestId,
    guestId,
    firstName,
    lastName,
    familyName,
    name,
    aside: holdsFamily ? null : familyName,
  };
}

function whoAnswered(row: RsvpAnswerRow): AnswerPerson {
  const { guestId, familyId, familyName } = row;
  if (guestId !== null) {
    const { firstName, lastName } = row;
    return personOf({
      guestId,
      firstName: firstName ?? "",
      lastName: lastName ?? "",
      familyName,
    });
  }
  return {
    key: familyId,
    guestId: null,
    firstName: "",
    lastName: "",
    familyName,
    name: familyName,
    aside: null,
  };
}

const choice = (
  key: string,
  label: string,
  removed: boolean,
  rows: readonly RsvpAnswerRow[],
): AnswerChoice => ({
  key,
  label,
  removed,
  count: rows.length,
  people: rows.map(whoAnswered),
});

function choicesOf(question: RsvpQuestion, rows: readonly RsvpAnswerRow[]): AnswerChoice[] {
  if (question.kind === "yes_no") {
    return [true, false].map((value) => {
      const label = value ? "Yes" : "No";
      return choice(
        label,
        label,
        false,
        rows.filter(({ boolValue }) => boolValue === value),
      );
    });
  }
  const all = question.options.map(({ id, label, retired }) => {
    const chose = rows.filter(({ optionId }) => optionId === id);
    const removed = chose.length > 0 ? chose.some(({ optionRetired }) => optionRetired) : retired;
    return choice(id, label, removed, chose);
  });
  return [
    ...all.filter(({ removed, count }) => !removed && (!question.retired || count > 0)),
    ...all.filter(({ removed, count }) => removed && count > 0),
  ];
}

function answered(question: RsvpQuestion, rows: readonly RsvpAnswerRow[]): AnsweredQuestion {
  const inWords = question.kind === "text";
  return {
    question,
    total: rows.length,
    choices: inWords ? null : choicesOf(question, rows),
    texts: inWords
      ? rows.map((row) => Object.assign(whoAnswered(row), { text: row.textValue ?? "" }))
      : null,
  };
}

/**
 * Put an event's answers beside the questions they were given to. An answer
 * whose question or choice is not in the list is left out, since the page has
 * no words for it, and `agrees` says so.
 */
export function answerSections(
  questions: readonly RsvpQuestion[],
  view: RsvpAnswersView,
): AnswerSections {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const rowsOf = new Map<string, RsvpAnswerRow[]>();
  let worded = true;
  for (const row of view.answers) {
    const question = byId.get(row.questionId);
    const known =
      question !== undefined &&
      (row.optionId === null || question.options.some(({ id }) => id === row.optionId));
    if (!known) {
      worded = false;
      continue;
    }
    const rows = rowsOf.get(row.questionId);
    if (rows) rows.push(row);
    else rowsOf.set(row.questionId, [row]);
  }

  const { meal } = view;
  const liveMeal = questions.find(({ kind, retired }) => kind === "meal" && !retired);
  const mealRows = meal ? (rowsOf.get(meal.questionId) ?? []) : [];
  const dishes = (meal?.confirmed ?? []).map(({ optionId, label, count }) => {
    const chose = mealRows.filter((row) => row.optionId === optionId && !row.optionRetired);
    return Object.assign(choice(optionId, label, false, chose), { count });
  });
  const named = dishes.every(({ people, count }) => people.length === count);

  const others = questions.filter(({ id }) => id !== meal?.questionId);
  const join = (question: RsvpQuestion) => answered(question, rowsOf.get(question.id) ?? []);
  return {
    meal: meal && {
      question: byId.get(meal.questionId) ?? null,
      attending: meal.attending,
      dishes,
      chooseAgain: meal.needsReview.map((guest) =>
        Object.assign(personOf(guest), { chose: guest.label }),
      ),
      noChoice: meal.noChoice.map(personOf),
    },
    asked: others.filter(({ retired }) => !retired).map(join),
    retired: others
      .filter(({ retired }) => retired)
      .map(join)
      .filter(({ total }) => total > 0),
    agrees: worded && liveMeal?.id === meal?.questionId && (named || !view.complete),
  };
}

/** A test of whether a search finds someone by their own name or their
 *  household's. */
export const personMatcher = (query: string): ((person: AnswerPerson) => boolean) => {
  const matches = termsMatcher(query);
  return ({ name, familyName }) => matches(`${name} ${familyName}`.toLowerCase());
};

/** Whether a search finds this person. */
export const matchesPerson = (person: AnswerPerson, query: string): boolean =>
  personMatcher(query)(person);
