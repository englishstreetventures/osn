import {
  GUEST_RSVP_CONSENT,
  hasHiddenCharacter,
  hasVisibleText,
  MAX_TEXT_ANSWER_CHARS,
  normaliseRsvpText,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";

import { isPlusOne } from "./plus-one";
import type { EventSummary, FamilyMember, RsvpSummary } from "./types";
import { formatNames } from "./utils";

const KINDS = ["text", "single_choice", "yes_no", "meal"] as const;
const SCOPES = ["person", "household"] as const;

export type QuestionKind = (typeof KINDS)[number];
export type QuestionScope = (typeof SCOPES)[number];

/** A question the event still asks, with the choices still on offer. */
export interface RsvpQuestion {
  id: string;
  kind: QuestionKind;
  /** `person`: asked of each guest who is coming. `household`: asked once. */
  scope: QuestionScope;
  prompt: string;
  /** Sent back with an answer, so one given to older wording is refused. */
  rev: number;
  /** Empty for a question of another kind than a choice or a meal. */
  options: readonly { id: string; label: string }[];
}

/** An answer on file. Exactly one of the three values is set. */
export interface StoredAnswer {
  questionId: string;
  eventId: string;
  /** Null for the household's answer. */
  guestId: string | null;
  optionId: string | null;
  textValue: string | null;
  boolValue: boolean | null;
  /** The choice made is no longer on offer. */
  optionRetired: boolean;
  /** The choice's words, when the question on the page cannot supply them. */
  retiredLabel: string | null;
  /** False once the couple stopped asking, or the wedding left Gold: the answer
   *  can be cleared and not changed. */
  asked: boolean;
  /** The question's words, when `asked` is false. */
  prompt: string | null;
}

function known<T extends string>(words: readonly T[], value: unknown): value is T {
  return words.some((word) => word === value);
}

const said = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** The question and whose answer it is, as one map key. */
export const answerKey = (questionId: string, guestId: string | null): string =>
  `${questionId}::${guestId ?? ""}`;

/** Whether an {@link answerKey} is of one of this guest's own answers. */
export const isAnswerOf = (key: string, guestId: string): boolean => key.endsWith(`::${guestId}`);

function readOptions(value: unknown): { id: string; label: string }[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const options = new Map<string, { id: string; label: string }>();
  for (const option of value as unknown[]) {
    if (typeof option !== "object" || option === null) continue;
    if (!("id" in option) || typeof option.id !== "string" || options.has(option.id)) continue;
    if (!("label" in option) || !said(option.label)) continue;
    options.set(option.id, { id: option.id, label: option.label });
  }
  return [...options.values()];
}

/**
 * The questions an event carries, in the couple's order. Only well-formed ones
 * of a kind and scope this build knows are kept, so a broken or newer question
 * costs the guest that question and never the invite.
 */
export function readQuestions(event: Pick<EventSummary, "questions">): RsvpQuestion[] {
  if (!Array.isArray(event.questions)) return [];
  const questions = new Map<string, RsvpQuestion>();
  for (const q of event.questions as unknown[]) {
    if (typeof q !== "object" || q === null) continue;
    if (!("id" in q) || typeof q.id !== "string" || questions.has(q.id)) continue;
    if (!("kind" in q) || !known(KINDS, q.kind)) continue;
    if (!("scope" in q) || !known(SCOPES, q.scope)) continue;
    if (!("prompt" in q) || !said(q.prompt)) continue;
    if (!("rev" in q) || typeof q.rev !== "number") continue;
    const options = readOptions("options" in q ? q.options : undefined);
    if (options === null) continue;
    const { id, kind, scope, prompt, rev } = q;
    questions.set(id, { id, kind, scope, prompt, rev, options });
  }
  return [...questions.values()];
}

function readAnswer(a: unknown): StoredAnswer | null {
  if (typeof a !== "object" || a === null) return null;
  if (!("questionId" in a) || typeof a.questionId !== "string") return null;
  if (!("eventId" in a) || typeof a.eventId !== "string") return null;
  if (!("guestId" in a) || (a.guestId !== null && typeof a.guestId !== "string")) return null;
  if (!("asked" in a) || typeof a.asked !== "boolean") return null;
  const optionId = "optionId" in a ? a.optionId : null;
  const textValue = "textValue" in a ? a.textValue : null;
  const boolValue = "boolValue" in a ? a.boolValue : null;
  if (optionId !== null && typeof optionId !== "string") return null;
  if (textValue !== null && typeof textValue !== "string") return null;
  if (boolValue !== null && typeof boolValue !== "boolean") return null;
  if ([optionId, textValue, boolValue].filter((v) => v !== null).length !== 1) return null;
  const optionRetired = "optionRetired" in a && a.optionRetired === true;
  const retiredLabel = "retiredLabel" in a && said(a.retiredLabel) ? a.retiredLabel : null;
  const prompt = "prompt" in a && said(a.prompt) ? a.prompt : null;
  if (optionId !== null && retiredLabel === null && (optionRetired || !a.asked)) return null;
  if (!a.asked && prompt === null) return null;
  return {
    questionId: a.questionId,
    eventId: a.eventId,
    guestId: a.guestId,
    optionId,
    textValue,
    boolValue,
    optionRetired,
    retiredLabel,
    asked: a.asked,
    prompt,
  };
}

/**
 * The household's answers on file, from the claim or a save. One the page could
 * not put into words is dropped, like a broken question: it stays stored, and
 * the form neither shows it nor asks for a tick over it.
 */
export function readAnswers(value: unknown): StoredAnswer[] {
  if (!Array.isArray(value)) return [];
  const answers = new Map<string, StoredAnswer>();
  for (const item of value as unknown[]) {
    const answer = readAnswer(item);
    if (answer === null) continue;
    const key = answerKey(answer.questionId, answer.guestId);
    if (!answers.has(key)) answers.set(key, answer);
  }
  return [...answers.values()];
}

/**
 * What the guest did to one answer on this form: a value for a question of that
 * kind (an option's id, `yes` or `no`, or text), or null for a clear. An answer
 * they left alone has no draft.
 */
export type Draft = { kind: QuestionKind; value: string } | null;

/** The form's drafts by {@link answerKey}. */
export type Drafts = ReadonlyMap<string, Draft>;

/** The dietary requirements of one reply. */
export interface Dietary {
  text: string;
  presets: readonly string[];
}

/** Whether there is anything in them to store. */
export const holdsDietary = ({ text, presets }: Dietary): boolean =>
  text.trim().length > 0 || presets.length > 0;

/**
 * Everything the rules here read: one event's part of the form, as it stands.
 * They decide what the form shows, whom its one tick covers and what a save
 * sends; the components draw what they return and decide nothing themselves
 * (`wiki/cire/cire-rsvp-questions.md` §The form on the invite).
 */
export interface AnswerForm {
  /** The household's members invited to the event, plus-ones included. */
  members: readonly FamilyMember[];
  questions: readonly RsvpQuestion[];
  /** The answers on file for this event. */
  answers: readonly StoredAnswer[];
  drafts: Drafts;
  /** The answer chosen on the form, or null for none yet. */
  choice: (guestId: string) => "attending" | "declined" | null;
  /** The reply on file. */
  onFile: (guestId: string) => RsvpSummary | undefined;
  /** The dietary requirements the form holds. */
  dietary: (guestId: string) => Dietary;
  /** The member the page shows as answering. */
  answeringAs: string | null;
}

/** The one value an answer holds. */
export type AnswerValue = { optionId: string } | { textValue: string } | { boolValue: boolean };

/** One question, or one answer on file, as the form shows it. */
export interface AnswerRow {
  key: string;
  questionId: string;
  guestId: string | null;
  /** Whose answer it is, when more than one person is asked; else empty. */
  subject: string;
  prompt: string;
  /** The question to answer; null when the answer can only be cleared. */
  question: RsvpQuestion | null;
  stored: StoredAnswer | null;
  /** What the control holds; empty for no answer. */
  value: string;
  /** The words of a stored choice no longer on offer, whatever was done to it
   *  here: the form keeps their place until the save, and shows them while the
   *  answer is left alone (not {@link changed}). */
  retired: string | null;
  /** The answer on file in words, for a row with no control. */
  words: string;
  /** An answer on file that this save takes away. */
  cleared: boolean;
  /** Whether the household has an answer here once this save lands. */
  held: boolean;
  /** Whether that answer differs from the one on file. */
  changed: boolean;
  /** The value the save should leave on file. */
  expected: AnswerValue | null;
}

/** The value of an answer on file. */
export function storedValue(answer: StoredAnswer): AnswerValue {
  if (answer.optionId !== null) return { optionId: answer.optionId };
  if (answer.textValue !== null) return { textValue: answer.textValue };
  return { boolValue: answer.boolValue === true };
}

/** Whether two answers say the same, null being none. */
export function sameValue(a: AnswerValue | null, b: AnswerValue | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameRow(a: AnswerRow, b: AnswerRow): boolean {
  const now = new Map<string, unknown>(Object.entries(b));
  return (
    sameValue(a.expected, b.expected) &&
    Object.entries(a).every(([field, value]) => field === "expected" || value === now.get(field))
  );
}

/**
 * The rows to draw now, with every one that says what it said before as the
 * same object: a letter typed in one answer then redraws that answer alone.
 */
export function keepRows(
  held: readonly AnswerRow[] = [],
  now: readonly AnswerRow[],
): readonly AnswerRow[] {
  const before = new Map(held.map((row) => [row.key, row]));
  return now.map((row) => {
    const was = before.get(row.key);
    return was !== undefined && sameRow(was, row) ? was : row;
  });
}

const takesOption = (kind: QuestionKind): boolean => kind === "meal" || kind === "single_choice";

function fits(question: RsvpQuestion, answer: StoredAnswer): boolean {
  if (question.kind === "text") return answer.textValue !== null;
  if (question.kind === "yes_no") return answer.boolValue !== null;
  if (answer.optionId === null) return false;
  return answer.optionRetired || question.options.some((o) => o.id === answer.optionId);
}

function draftedValue(question: RsvpQuestion, draft: NonNullable<Draft>): AnswerValue | null {
  if (question.kind === "text") return { textValue: normaliseRsvpText(draft.value) };
  if (question.kind === "yes_no") return { boolValue: draft.value === "yes" };
  return question.options.some((o) => o.id === draft.value) ? { optionId: draft.value } : null;
}

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc]/;

/** The couple's or a guest's words, to set inside one of the form's own
 *  sentences: right-to-left ones are kept apart from it, so their last mark
 *  stays at their own end. */
export const quoted = (words: string): string =>
  RIGHT_TO_LEFT.test(words) ? `\u2068${words}\u2069` : words;

/** An answer on file in words, as the closed form and a row with no control
 *  show it. */
export function answerWords(answer: StoredAnswer, question: RsvpQuestion | null): string {
  if (answer.textValue !== null) return answer.textValue;
  if (answer.boolValue !== null) return answer.boolValue ? "Yes" : "No";
  const offered = question?.options.find((o) => o.id === answer.optionId)?.label;
  const label = offered ?? answer.retiredLabel ?? "";
  return answer.optionRetired ? `${quoted(label)} (no longer on offer)` : label;
}

const blank = (draft: Draft | undefined): boolean =>
  draft === null || (draft?.kind === "text" && normaliseRsvpText(draft.value) === "");

function questionRow(
  form: AnswerForm,
  question: RsvpQuestion,
  guestId: string | null,
  onFile: StoredAnswer | undefined,
  subject: string,
): AnswerRow {
  const key = answerKey(question.id, guestId);
  const stored = onFile && fits(question, onFile) ? onFile : null;
  const { id: questionId, prompt } = question;
  const retired = stored?.optionRetired === true ? stored.retiredLabel : null;
  const row = { key, questionId, guestId, subject, prompt, question, stored, retired };
  const draft = form.drafts.get(key);
  if (blank(draft)) {
    const value = draft?.value ?? "";
    const cleared = stored !== null;
    const none = { words: "", held: false, changed: cleared, expected: null };
    return { ...row, ...none, value, cleared };
  }
  const given = draft && draft.kind === question.kind ? draftedValue(question, draft) : null;
  if (draft && given) {
    const changed = stored === null || !sameValue(given, storedValue(stored));
    const now = { value: draft.value, held: true, changed, expected: given };
    return { ...row, ...now, words: "", cleared: false };
  }
  const untouched = { words: "", cleared: false, changed: false, held: stored !== null };
  const expected = onFile ? storedValue(onFile) : null;
  if (stored === null || stored.optionRetired) return { ...row, ...untouched, value: "", expected };
  const value = stored.optionId ?? stored.textValue ?? (stored.boolValue === true ? "yes" : "no");
  return { ...row, ...untouched, value, expected };
}

function clearOnlyRow(
  form: AnswerForm,
  stored: StoredAnswer,
  question: RsvpQuestion | null,
  subject: string,
): AnswerRow {
  const key = answerKey(stored.questionId, stored.guestId);
  const cleared = form.drafts.has(key) && blank(form.drafts.get(key));
  return {
    key,
    questionId: stored.questionId,
    guestId: stored.guestId,
    subject,
    prompt: stored.prompt ?? question?.prompt ?? "",
    question: null,
    stored,
    value: "",
    retired: null,
    words: answerWords(stored, question),
    cleared,
    held: !cleared,
    changed: cleared,
    expected: cleared ? null : storedValue(stored),
  };
}

function rowsFor(
  form: AnswerForm,
  guestId: string | null,
  answerable: boolean,
  subject = "",
): AnswerRow[] {
  const scope: QuestionScope = guestId === null ? "household" : "person";
  const mine = form.answers.filter((a) => a.guestId === guestId);
  const rows: AnswerRow[] = [];
  for (const question of form.questions) {
    if (question.scope !== scope) continue;
    const onFile = mine.find((a) => a.questionId === question.id);
    if (onFile && !onFile.asked) continue;
    const choosable = !takesOption(question.kind) || question.options.length > 0;
    if (answerable && choosable) rows.push(questionRow(form, question, guestId, onFile, subject));
    else if (onFile && fits(question, onFile)) {
      rows.push(clearOnlyRow(form, onFile, question, subject));
    }
  }
  for (const answer of mine) {
    if (!answer.asked) rows.push(clearOnlyRow(form, answer, null, subject));
  }
  return rows;
}

/**
 * The answers on file for one guest, or for the household, as words: what the
 * form shows once RSVPs have closed. The couple's order, then the questions no
 * longer asked.
 */
export function rowsOnFile(form: AnswerForm, guestId: string | null): AnswerRow[] {
  return rowsFor(form, guestId, false);
}

const attends = (form: AnswerForm, member: FamilyMember): boolean =>
  form.choice(member.guestId) === "attending";

/**
 * What a guest who is coming is asked: every person question of the event, in
 * the couple's order, then the answers on file to questions no longer asked.
 */
export function personRows(form: AnswerForm, guestId: string): AnswerRow[] {
  const asked = form.members.filter((m) => attends(form, m));
  const name = form.members.find((m) => m.guestId === guestId)?.firstName ?? "";
  const subject = asked.length > 1 ? name : "";
  return rowsFor(form, guestId, true, subject);
}

/**
 * Whether nobody of the household may come to the event once this save lands,
 * which is when the API removes the household's answers: every member the couple
 * invited has said no, here or on file, and no plus-one is coming. A plus-one
 * counts only by coming; a member who is undecided, or has not answered, still
 * may (`householdMayCome` in `cire/api/src/services/rsvp-answers.ts`).
 */
export function nobodyMayCome(
  members: readonly FamilyMember[],
  status: (guestId: string) => RsvpSummary["status"] | null | undefined,
): boolean {
  return members.every((m) =>
    isPlusOne(m) ? status(m.guestId) !== "attending" : status(m.guestId) === "declined",
  );
}

const goesWithNoes = (form: AnswerForm): boolean =>
  nobodyMayCome(form.members, (id) => form.choice(id) ?? form.onFile(id)?.status);

/**
 * What the household is asked once, as a whole. The questions open once
 * somebody is coming and a member the couple invited has answered, since the
 * API takes such an answer only beside that member's reply. Until then an
 * answer on file stays on show in words, with nothing to change and its Clear.
 * When this save removes the household's answers, nothing is shown
 * ({@link removesHouseholdAnswers} says so instead).
 */
export function householdRows(form: AnswerForm): AnswerRow[] {
  if (goesWithNoes(form)) return [];
  const answerable =
    form.members.some((m) => attends(form, m)) &&
    form.members.some((m) => !isPlusOne(m) && form.choice(m.guestId) !== null);
  return rowsFor(form, null, answerable);
}

/** Every question and answer the form has on show. */
export function shownRows(form: AnswerForm): AnswerRow[] {
  const coming = form.members.filter((m) => attends(form, m));
  return [...coming.flatMap((m) => personRows(form, m.guestId)), ...householdRows(form)];
}

/** Whether this save's no takes away answers on file for this guest. */
export function removesAnswersOf(form: AnswerForm, guestId: string): boolean {
  return form.choice(guestId) === "declined" && form.answers.some((a) => a.guestId === guestId);
}

/** Whether this save's noes take away answers on file for the household. */
export function removesHouseholdAnswers(form: AnswerForm): boolean {
  return goesWithNoes(form) && form.answers.some((a) => a.guestId === null);
}

/** Whom the form's one tick speaks for. */
export interface Coverage {
  /** Members the couple invited, for themselves. */
  own: readonly FamilyMember[];
  /** Plus-ones, whose agreement the household confirms. */
  plusOnes: readonly FamilyMember[];
  /** The one of `own` who stands behind a household answer given or changed
   *  here. */
  signer?: FamilyMember | undefined;
}

/**
 * The member who speaks for the household on this save: the one answering, or
 * one the tick covers already, or the first who is coming, or the first who has
 * answered.
 */
export function signerFor(
  form: AnswerForm,
  own: readonly FamilyMember[],
): FamilyMember | undefined {
  const able = form.members.filter((m) => !isPlusOne(m) && form.choice(m.guestId) !== null);
  return (
    able.find((m) => m.guestId === form.answeringAs) ??
    own[0] ??
    able.find((m) => attends(form, m)) ??
    able[0]
  );
}

/**
 * Whom the tick covers: every guest who is coming and has dietary requirements
 * or an answer to be stored. A household answer given or changed here also needs
 * one member of the household behind it, since the API stores it under that
 * member's consent ({@link signerFor}). A household answer left as it was asks
 * nobody, so a guest can say they are coming without agreeing to an
 * answer somebody else gave. Nothing this save removes counts.
 */
export function coverage(form: AnswerForm): Coverage {
  const covered = form.members.filter(
    (m) =>
      attends(form, m) &&
      (holdsDietary(form.dietary(m.guestId)) ||
        personRows(form, m.guestId).some((row) => row.held)),
  );
  const own = covered.filter((m) => !isPlusOne(m));
  const plusOnes = covered.filter((m) => isPlusOne(m));
  const given = householdRows(form).some((row) => row.held && row.changed);
  const signer = given ? signerFor(form, own) : undefined;
  return { own: form.members.filter((m) => m === signer || own.includes(m)), plusOnes, signer };
}

const namesOf = (people: readonly FamilyMember[]): string =>
  formatNames(people.map((m) => m.firstName));

/** The words beside the box: the consent copies of `@cire/dietary`, unchanged. */
export function consentWords({ own, plusOnes }: Coverage): string {
  if (own.length === 0) return PLUS_ONE_RSVP_ATTESTATION.text(namesOf(plusOnes));
  const words = GUEST_RSVP_CONSENT.text(namesOf(own));
  if (plusOnes.length === 0) return words;
  return `${words} ${PLUS_ONE_RSVP_ATTESTATION.added(namesOf(plusOnes))}`;
}

/** Why a save with the box unticked goes nowhere, naming everyone it is for. */
export function consentRefusal({ own, plusOnes }: Coverage): string {
  if (own.length === 0) {
    return `Please tick the box to confirm that ${namesOf(plusOnes)} agreed to this being stored, or clear it.`;
  }
  const agreed = plusOnes.length === 0 ? "" : ` and to confirm that ${namesOf(plusOnes)} agreed`;
  return `Please tick the box to let us store this for ${namesOf(own)}${agreed}, or clear it.`;
}

/** The question, and whose answer it is when more than one person is asked. */
export const about = (row: Pick<AnswerRow, "prompt" | "subject">): string =>
  row.subject === "" ? quoted(row.prompt) : `${quoted(row.prompt)} (${row.subject})`;

/** The first typed answer the API would refuse, and what to tell the guest. The
 *  same checks as the API's, on the same folded text. */
export function textFault(rows: readonly AnswerRow[]): { key: string; words: string } | null {
  for (const row of rows) {
    if (row.question?.kind !== "text" || !row.held) continue;
    const text = normaliseRsvpText(row.value);
    if (hasHiddenCharacter(text) || !hasVisibleText(text)) {
      const words = "this answer has characters we can't store. Please type it again.";
      return { key: row.key, words: `${about(row)}: ${words}` };
    }
    if (text.length > MAX_TEXT_ANSWER_CHARS) {
      const words = `please keep this answer to ${MAX_TEXT_ANSWER_CHARS} characters.`;
      return { key: row.key, words: `${about(row)}: ${words}` };
    }
  }
  return null;
}

/** One answer of a save's body, as `POST /api/rsvp` takes it. */
export type AnswerItem = { questionId: string; guestId?: string } & (
  | ({ rev: number } & AnswerValue)
  | { clear: true }
);

/**
 * The answers a save sends: the ones given, changed or cleared here. One left
 * alone is never sent, since another device may have changed it. An answer to a
 * question no longer asked is only ever cleared, and nothing is sent for a guest
 * who is not coming: their no removes what is on file.
 */
export function answerItems(form: AnswerForm): AnswerItem[] {
  const items: AnswerItem[] = [];
  for (const row of shownRows(form)) {
    if (!row.changed) continue;
    const of =
      row.guestId === null
        ? { questionId: row.questionId }
        : { questionId: row.questionId, guestId: row.guestId };
    if (row.cleared) items.push({ ...of, clear: true });
    else if (row.question !== null && row.expected !== null) {
      items.push({ ...of, rev: row.question.rev, ...row.expected });
    }
  }
  return items;
}

/**
 * The answers on file that the questions a page holds are too old for: one to a
 * question or a choice the page lacks, or to one it still offers and the couple
 * have retired. The page then reads the invite again. Each is named with how it
 * stands, so the page can tell one it has already read the invite for.
 */
export function outOfStep(
  questions: readonly RsvpQuestion[],
  answers: readonly StoredAnswer[],
): string[] {
  const behind = answers.filter((answer) => {
    const question = questions.find((q) => q.id === answer.questionId);
    if (!answer.asked) return question !== undefined;
    if (question === undefined || !fits(question, answer)) return true;
    return answer.optionRetired && question.options.some((o) => o.id === answer.optionId);
  });
  return behind.map(({ questionId, guestId, asked, optionId, optionRetired }) =>
    JSON.stringify([questionId, guestId, asked, optionId, optionRetired]),
  );
}
