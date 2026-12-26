import {
  hasHiddenCharacter,
  hasVisibleText,
  MAX_TEXT_ANSWER_CHARS,
  normaliseRsvpText,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
} from "@cire/dietary";

import type { RsvpStatus } from "./rsvp-filter";
import type { SavedReply } from "./rsvp-save";

export type QuestionKind = "text" | "single_choice" | "yes_no" | "meal";
/** `person`: asked of each guest who is coming. `household`: asked once. */
export type QuestionScope = "person" | "household";
/** The kinds of data a save can delete, as the API names them. */
export type RemovalKind = "dietary" | "meal" | "answers" | "household_answers";

/** A question the event asks now, with the choices on offer. */
export interface AskedQuestion {
  id: string;
  kind: QuestionKind;
  scope: QuestionScope;
  prompt: string;
  /** Sent back with an answer, so one given to older wording is refused. */
  rev: number;
  options: readonly { id: string; label: string }[];
}

/** An answer on file. Exactly one of the three values is set. */
export interface HeldAnswer {
  questionId: string;
  /** Null for the household's answer. */
  guestId: string | null;
  optionId: string | null;
  textValue: string | null;
  boolValue: boolean | null;
  optionRetired: boolean;
  /** False once the question is retired, or the wedding is below Gold: the
   *  answer can then be cleared and not changed. */
  asked: boolean;
  /** The question's words, when `asked` is false. */
  prompt?: string;
  /** The choice's words, when no question on offer supplies them. */
  retiredLabel?: string;
}

/** One reply as `GET …/guests/:guestId/rsvps/:eventId` gives it. */
export interface ReplyRead {
  name: string;
  plusOne: boolean;
  reply: Omit<SavedReply, "guestId"> | null;
  canAsk: boolean;
  questions: readonly AskedQuestion[];
  answers: readonly HeldAnswer[];
  /** The kinds of answer on file that a host may not see. */
  hidden: readonly RemovalKind[];
  /** What saving each status would delete. A yes deletes nothing. */
  removedBy: Readonly<Record<"declined" | "maybe", readonly RemovalKind[]>>;
  /** Stands for the reply as it was read, for the save to name. */
  basis: string;
}

/** Any body those two routes answer with: a read, a saved reply or a refusal. */
export interface ReplyBody extends Partial<ReplyRead> {
  rsvp?: SavedReply;
  error?: string;
  /** What a save would delete, on a refusal that asks for a confirmation. */
  removes?: readonly RemovalKind[];
}

/** Whether a 200 from the read is a reply this page can open on. */
export const isReplyRead = (body: ReplyBody | null): body is ReplyRead => body?.basis !== undefined;

/** The guest a form was opened on, and what the page that opened it knows. */
export interface OpenedRow {
  eventId: string;
  eventName: string;
  guestId: string;
  firstName: string;
  lastName: string;
  familyName: string;
  plusOne: boolean;
  reply: { status: RsvpStatus; dietary: string; dietaryPresets: readonly string[] } | null;
}

/**
 * The form as it stands: what the host did, over the reply it was opened on.
 * A part they have not touched has no draft and shows what is on file, so it
 * follows the read when that lands.
 */
export interface ReplyForm {
  opened: OpenedRow;
  /** Null until the read lands. */
  read: ReplyRead | null;
  status?: RsvpStatus;
  dietaryText?: string;
  dietaryPresets?: readonly string[];
  /** By question id: an option's id, `yes` or `no`, or text; null for a clear. */
  answers: ReadonlyMap<string, string | null>;
  /** The values on the form when the box was ticked, or null while unticked. */
  ticked: readonly string[] | null;
}

type AnswerValue = { optionId: string } | { textValue: string } | { boolValue: boolean };

/** One question, or one answer on file, as the form shows it. */
export interface AnswerRow {
  questionId: string;
  prompt: string;
  /** Null when the answer can only be cleared. */
  question: AskedQuestion | null;
  /** What the control holds; empty for no answer. */
  value: string;
  /** The answer on file in words, for a row with no control. */
  words: string;
  /** The words of a stored choice no longer on offer, until another is made. */
  retired: string | null;
  /** Whether there is an answer here once this save lands. */
  held: boolean;
  /** An answer on file that this save takes away. */
  cleared: boolean;
  /** The value this save gives, when it is not the one on file. */
  given: AnswerValue | null;
}

type AnswerItem = { questionId: string } & (({ rev: number } & AnswerValue) | { clear: true });

/** The body of `PUT …/guests/:guestId/rsvps/:eventId`. */
export interface SaveBody {
  status: RsvpStatus;
  basis?: string;
  dietary?: string;
  dietaryPresets?: readonly string[];
  answers?: readonly AnswerItem[];
  dietaryConsent?: true;
  dietaryAttestation?: string;
  dietaryAttestedName?: string;
  confirmedRemoval?: readonly RemovalKind[];
}

/** A form just opened on a row: nothing read, nothing touched, no tick. */
export const openForm = (opened: OpenedRow): ReplyForm => ({
  opened,
  read: null,
  answers: new Map(),
  ticked: null,
});

const onFile = ({ read, opened }: ReplyForm): OpenedRow["reply"] =>
  read === null ? opened.reply : read.reply;

/** Whether the reply is a plus-one's. */
export const isPlusOne = ({ read, opened }: ReplyForm): boolean => read?.plusOne ?? opened.plusOne;

const rowName = (row: OpenedRow): string => `${row.firstName} ${row.lastName}`.trim();

/** The guest's full name, as stored now once the read has landed. */
export const guestName = ({ read, opened }: ReplyForm): string => read?.name ?? rowName(opened);

/** How the form speaks of the guest: their first name, or the whole of a name
 *  that is no longer the row's. */
export const shortName = (form: ReplyForm): string =>
  guestName(form) === rowName(form.opened) ? form.opened.firstName : guestName(form);

/** A plus-one's new name, when the read names somebody else; a reply drafted
 *  for one person is never saved for another. */
export const renamedTo = (form: ReplyForm): string | null =>
  form.read !== null && isPlusOne(form) && form.read.name.trim() !== rowName(form.opened)
    ? form.read.name
    : null;

/** The status the form shows. A guest with no reply opens on Attending. */
export const statusOf = (form: ReplyForm): RsvpStatus =>
  form.status ?? onFile(form)?.status ?? "attending";

/** Dietary requirements: the ones picked from the list, and the typed rest. */
export interface DietaryDraft {
  text: string;
  presets: readonly string[];
}

/** The dietary requirements the form shows. */
export const dietaryOf = (form: ReplyForm): DietaryDraft => ({
  text: form.dietaryText ?? onFile(form)?.dietary ?? "",
  presets: form.dietaryPresets ?? onFile(form)?.dietaryPresets ?? [],
});

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  new Set(a).size === new Set(b).size && a.every((key) => b.includes(key));

/** Whether the dietary requirements on the form differ from the ones on file. */
export function dietaryEdited(form: ReplyForm): boolean {
  const { text, presets } = dietaryOf(form);
  const was = onFile(form);
  return (
    text.trim() !== (was?.dietary ?? "").trim() || !sameSet(presets, was?.dietaryPresets ?? [])
  );
}

const takesOption = (kind: QuestionKind): boolean => kind === "meal" || kind === "single_choice";

const YES = "yes";

function storedValue(answer: HeldAnswer): AnswerValue {
  if (answer.optionId !== null) return { optionId: answer.optionId };
  if (answer.textValue !== null) return { textValue: answer.textValue };
  return { boolValue: answer.boolValue === true };
}

const draftedValue = (question: AskedQuestion, draft: string): AnswerValue => {
  if (question.kind === "text") return { textValue: normaliseRsvpText(draft) };
  if (question.kind === "yes_no") return { boolValue: draft === YES };
  return { optionId: draft };
};

const sameValue = (a: AnswerValue | null, b: AnswerValue | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** Words set inside one of the form's own sentences, kept apart from it so a
 *  right-to-left prompt leaves the sentence in order. */
export const quoted = (words: string): string => `“⁨${words}⁩”`;

function wordsOf(answer: HeldAnswer, question: AskedQuestion | undefined): string {
  if (answer.textValue !== null) return answer.textValue;
  if (answer.boolValue !== null) return answer.boolValue ? "Yes" : "No";
  const offered = question?.options.find((option) => option.id === answer.optionId)?.label;
  if (offered !== undefined) return offered;
  return answer.optionRetired
    ? `${answer.retiredLabel ?? ""} (no longer on offer)`
    : (answer.retiredLabel ?? "");
}

const isBlank = (draft: string | null): boolean =>
  draft === null || normaliseRsvpText(draft) === "";

function askedRow(
  form: ReplyForm,
  question: AskedQuestion,
  stored: HeldAnswer | undefined,
): AnswerRow {
  const { id: questionId, prompt } = question;
  const was = stored === undefined ? null : storedValue(stored);
  const gone = stored?.optionRetired === true;
  const row = { questionId, prompt, question, words: "", retired: null, given: null };
  const draft = form.answers.get(questionId);
  if (draft === undefined) {
    const value =
      stored === undefined || gone
        ? ""
        : (stored.optionId ?? stored.textValue ?? (stored.boolValue === true ? YES : "no"));
    const retired = gone ? (stored.retiredLabel ?? "") : null;
    return { ...row, value, retired, held: stored !== undefined, cleared: false };
  }
  if (isBlank(draft)) {
    return { ...row, value: draft ?? "", held: false, cleared: stored !== undefined };
  }
  const value = draft ?? "";
  const given = draftedValue(question, value);
  return { ...row, value, held: true, cleared: false, given: sameValue(given, was) ? null : given };
}

function fixedRow(
  form: ReplyForm,
  stored: HeldAnswer,
  question: AskedQuestion | undefined,
): AnswerRow {
  const draft = form.answers.get(stored.questionId);
  const cleared = draft !== undefined && isBlank(draft);
  return {
    questionId: stored.questionId,
    prompt: question?.prompt ?? stored.prompt ?? "",
    question: null,
    value: "",
    words: wordsOf(stored, question),
    retired: null,
    held: !cleared,
    cleared,
    given: null,
  };
}

/**
 * What the form shows of one scope. A guest who is coming is asked every
 * question; otherwise only the household's answers on file show, in words, to
 * be cleared. A plus-one is never asked for the household.
 */
export function answerRows(form: ReplyForm, scope: QuestionScope): AnswerRow[] {
  const coming = statusOf(form) === "attending";
  if (form.read === null || (scope === "household" ? isPlusOne(form) : !coming)) return [];
  const { questions, answers } = form.read;
  const mine = answers.filter((answer) => (answer.guestId === null) === (scope === "household"));
  const rows: AnswerRow[] = [];
  for (const question of questions) {
    if (question.scope !== scope) continue;
    const stored = mine.find((answer) => answer.questionId === question.id);
    const choosable = !takesOption(question.kind) || question.options.length > 0;
    if (coming && choosable) rows.push(askedRow(form, question, stored));
    else if (stored) rows.push(fixedRow(form, stored, question));
  }
  for (const answer of mine) if (!answer.asked) rows.push(fixedRow(form, answer, undefined));
  return rows;
}

const allRows = (form: ReplyForm): AnswerRow[] => [
  ...answerRows(form, "person"),
  ...answerRows(form, "household"),
];

function newValues(form: ReplyForm): string[] {
  const values = allRows(form).flatMap(({ questionId, given }) =>
    given === null ? [] : [JSON.stringify([questionId, given])],
  );
  if (statusOf(form) === "declined" || !dietaryEdited(form)) return values;
  const { text, presets } = dietaryOf(form);
  const said = text.trim();
  return [...values, ...presets, ...(said === "" ? [] : [JSON.stringify(said)])];
}

/** Whether the box shows: this save stores something new about the guest. */
export const asksConsent = (form: ReplyForm): boolean => newValues(form).length > 0;

const settled = (form: ReplyForm): ReplyForm =>
  form.ticked !== null && newValues(form).every((value) => form.ticked?.includes(value))
    ? form
    : { ...form, ticked: null };

/**
 * The form after one change by the host. A tick stands for the values that were
 * on the form when it was made, so it goes as soon as there is another.
 */
export const change = (
  form: ReplyForm,
  drafts: Partial<Pick<ReplyForm, "status" | "dietaryText" | "dietaryPresets">>,
): ReplyForm => settled({ ...form, ...drafts });

/** The form after one answer was given, cleared (null) or put back as it is on
 *  file (undefined). */
export function giveAnswer(form: ReplyForm, questionId: string, draft?: string | null): ReplyForm {
  const answers = new Map(form.answers);
  if (draft === undefined) answers.delete(questionId);
  else answers.set(questionId, draft);
  return settled({ ...form, answers });
}

/** The box ticked, for the values now on the form, or unticked. */
export const tick = (form: ReplyForm, on: boolean): ReplyForm => ({
  ...form,
  ticked: on ? newValues(form) : null,
});

/**
 * The form over a newer read. Drafts stay; one that no longer fits its question
 * goes, and the answer on file shows again.
 */
export function land(form: ReplyForm, read: ReplyRead): ReplyForm {
  const fits = (questionId: string, draft: string | null): boolean => {
    const question = read.questions.find(({ id }) => id === questionId);
    if (question === undefined || draft === null) {
      return read.answers.some((answer) => answer.questionId === questionId);
    }
    return !takesOption(question.kind) || question.options.some((option) => option.id === draft);
  };
  const answers = new Map([...form.answers].filter(([id, draft]) => fits(id, draft)));
  return settled({ ...form, read, answers });
}

/**
 * What this save would delete without naming it, to be confirmed first. The
 * household's answers are left out when the save clears every one of them and
 * none is out of the host's sight.
 */
export function removals(form: ReplyForm): readonly RemovalKind[] {
  const status = statusOf(form);
  if (form.read === null || status === "attending") return [];
  const kinds = form.read.removedBy[status];
  const household = answerRows(form, "household");
  const named =
    household.length > 0 &&
    household.every((row) => row.cleared) &&
    !form.read.hidden.includes("household_answers");
  return named ? kinds.filter((kind) => kind !== "household_answers") : kinds;
}

/**
 * Whether this form may be saved as it stands. Without a read there is no
 * `basis`, and nothing to say what a reply would delete, so only a member's yes
 * or maybe goes through.
 */
export const savable = (form: ReplyForm): boolean =>
  form.read !== null || (!isPlusOne(form) && statusOf(form) !== "declined");

/** The words beside the box, and their version. */
export const attestation = (form: ReplyForm) =>
  isPlusOne(form) ? ORGANISER_PLUS_ONE_RSVP_ATTESTATION : ORGANISER_RSVP_ATTESTATION;

/** What to send: the status, and only what the host changed. */
export function saveBody(form: ReplyForm, confirmed: readonly RemovalKind[] = []): SaveBody {
  const body: SaveBody = { status: statusOf(form) };
  if (form.read !== null) body.basis = form.read.basis;
  if (body.status !== "declined" && dietaryEdited(form)) {
    const { text, presets } = dietaryOf(form);
    body.dietary = text.trim();
    body.dietaryPresets = presets;
  }
  const answers = allRows(form).flatMap(
    ({ questionId, question, given, cleared }): AnswerItem[] => {
      if (cleared) return [{ questionId, clear: true }];
      return given !== null && question !== null
        ? [{ questionId, rev: question.rev, ...given }]
        : [];
    },
  );
  if (answers.length > 0) body.answers = answers;
  if (asksConsent(form) && form.ticked !== null) {
    body.dietaryConsent = true;
    body.dietaryAttestation = attestation(form).version;
  }
  if (isPlusOne(form)) body.dietaryAttestedName = rowName(form.opened);
  if (confirmed.length > 0) body.confirmedRemoval = confirmed;
  return body;
}

/** The first typed answer the API would refuse, and what to say about it. */
export function textFault(form: ReplyForm): { questionId: string; text: string } | null {
  for (const { questionId, question, value, given, prompt } of allRows(form)) {
    if (question?.kind !== "text" || given === null) continue;
    const typed = normaliseRsvpText(value);
    if (hasHiddenCharacter(typed) || !hasVisibleText(typed)) {
      const text = `${quoted(prompt)}: this answer has characters we can't store. Please type it again.`;
      return { questionId, text };
    }
    if (typed.length > MAX_TEXT_ANSWER_CHARS) {
      const text = `${quoted(prompt)}: please keep this answer to ${MAX_TEXT_ANSWER_CHARS} characters.`;
      return { questionId, text };
    }
  }
  return null;
}

const OWN_WORDS = {
  dietary: "dietary requirements",
  meal: "meal choice",
  answers: "answers",
} as const;

type OwnKind = keyof typeof OWN_WORDS;

const isOwn = (kind: RemovalKind): kind is OwnKind => kind !== "household_answers";

const listOf = (words: readonly string[], joiner: string): string =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} ${joiner} ${words.at(-1) ?? ""}`;

/** The confirmation's words: what this save deletes, naming only what is in
 *  `kinds`. */
export function removalWords(form: ReplyForm, kinds: readonly RemovalKind[]): string {
  const { eventName } = form.opened;
  const reply = statusOf(form) === "declined" ? "no" : "maybe";
  const own = kinds.filter(isOwn).map((kind) => OWN_WORDS[kind]);
  const household = kinds.includes("household_answers") ? "the household's answers" : "";
  const what =
    own.length === 0
      ? `${household} for ${eventName}`
      : `their ${listOf(own, "and")} for ${eventName}${household && `, and ${household}`}`;
  return `Recording a ${reply} for ${shortName(form)} deletes ${what}. This cannot be undone.`;
}

function ownHeld({ read }: ReplyForm): OwnKind[] {
  if (read === null) return [];
  const seen = read.answers.flatMap((answer): OwnKind[] => {
    if (answer.guestId === null) return [];
    const question = read.questions.find(({ id }) => id === answer.questionId);
    return [question?.kind === "meal" ? "meal" : "answers"];
  });
  const held = new Set<RemovalKind>([...read.hidden, ...seen]);
  return (["meal", "answers"] as const).filter((kind) => held.has(kind));
}

/**
 * What happens to the answers on file while the reply is a maybe: they are
 * kept, and a host cannot see them. Empty when the guest has none.
 */
export function maybeNote(form: ReplyForm, othersComing: boolean): string {
  const held = ownHeld(form);
  if (statusOf(form) !== "maybe" || held.length === 0) return "";
  const one = held.length === 1 && held[0] === "meal";
  const own = `${shortName(form)}'s own ${listOf(
    held.map((kind) => OWN_WORDS[kind]),
    "and",
  )}`;
  const kept = `${own} ${one ? "stays" : "stay"} on file, out of sight here until their reply is Attending. Record a no to delete ${one ? "it" : "them"}.`;
  const household = form.read?.answers.some((answer) => answer.guestId === null) === true;
  return household && !othersComing && !removals(form).includes("household_answers")
    ? `${kept} The household's answers go out of sight too.`
    : kept;
}

/**
 * That an answer is on file which the host cannot see, beside the questions
 * whose answers would replace it. Empty when there is none, or nothing to ask.
 */
export function hiddenNote(form: ReplyForm, scope: QuestionScope): string {
  if (form.read === null || !answerRows(form, scope).some((row) => row.question !== null))
    return "";
  const { hidden } = form.read;
  if (scope === "household") {
    return hidden.includes("household_answers")
      ? `The ${form.opened.familyName} household already has answers on file that are not shown here. Anything you record now replaces them.`
      : "";
  }
  const kinds = (["meal", "answers"] as const).filter((kind) => hidden.includes(kind));
  if (kinds.length === 0) return "";
  const one = kinds.length === 1 && kinds[0] === "meal";
  const what = listOf(
    kinds.map((kind) => (kind === "meal" ? "a meal choice" : OWN_WORDS[kind])),
    "or",
  );
  return `${shortName(form)} already has ${what} on file that ${one ? "is" : "are"} not shown here. Anything you record now replaces ${one ? "it" : "them"}.`;
}

/** What a form with no read can still save, said after why it has none. */
export function unreadWords(form: ReplyForm, why: string | null): string {
  const what = savable(form)
    ? "You can still save a yes or a maybe, with dietary requirements."
    : `A ${isPlusOne(form) ? "plus-one's reply" : "no"} can only be saved once the questions have loaded.`;
  return `${why ?? "The questions could not be loaded."} ${what}`;
}

/** Why a save over an unticked box goes nowhere. */
export const consentRefusal = (form: ReplyForm): string =>
  `Confirm ${isPlusOne(form) ? "the plus-one" : "the guest"} consented before storing dietary requirements or answers.`;

/** Said when the guest, the event or the invitation is gone. */
export const goneWords = (eventName: string): string =>
  `This guest is no longer invited to ${eventName}.`;

/** Said in place of a form that closed while its save was out, and was refused. */
export const lostWords = (form: ReplyForm, why: string | null): string =>
  `${guestName(form)}'s reply was not saved. ${why ?? "Open it and record it again."}`;

/** Said in place of a form that closed while its save was out, when the
 *  connection went before the answer came. The save may have landed. */
export const unheardWords = (form: ReplyForm): string =>
  `${guestName(form)}'s reply may not have been saved. Open it to check.`;

export const QUESTIONS_MOVED =
  "The questions have changed since you opened this. Check the answers and save again.";
export const SAVE_FAILED = "Could not save this RSVP. Please try again.";
export const NOT_ALLOWED = "You don't have permission to record RSVPs.";
export const TOO_MANY = "Too many requests. Wait a minute and try again.";

const GONE: ReadonlySet<string> = new Set([
  "guest_not_found",
  "event_not_found",
  "guest_not_invited_to_event",
]);

/** Whether a refusal says the guest is not there to reply any more. */
export const isGone = (body: ReplyBody | null): boolean => GONE.has(body?.error ?? "");

const STALE_PAGE = "This page is out of date. Reload it and try again.";

const SAID = {
  payment_required: "Your plan no longer includes questions. You can clear answers, not add them.",
  plus_one_changed: "This plus-one's name has changed. Reload the page and try again.",
  dietary_attestation_outdated: STALE_PAGE,
  dietary_attestation_mismatch: STALE_PAGE,
  plus_one_dietary_unavailable: STALE_PAGE,
} as const;

const isSaid = (code: string): code is keyof typeof SAID => Object.hasOwn(SAID, code);

/** What a refused save asks of the form. */
export type Refusal =
  | { kind: "gone" | "questions" | "consent" | "moved" }
  | { kind: "unconfirmed"; removes: readonly RemovalKind[] }
  | { kind: "said"; text: string };

/** Read a refused `PUT`. A 401 is the caller's. */
export function refusalOf(status: number, body: ReplyBody | null): Refusal {
  const code = body?.error ?? "";
  if (isGone(body)) return { kind: "gone" };
  if (code === "question_changed" || code === "answer_invalid") return { kind: "questions" };
  if (code === "consent_required") return { kind: "consent" };
  if (code === "reply_changed") return { kind: "moved" };
  if (code === "removal_unconfirmed") {
    return { kind: "unconfirmed", removes: body?.removes ?? [] };
  }
  if (isSaid(code)) return { kind: "said", text: SAID[code] };
  if (status === 403) return { kind: "said", text: NOT_ALLOWED };
  if (status === 429) return { kind: "said", text: TOO_MANY };
  return { kind: "said", text: SAVE_FAILED };
}

/**
 * Whether everything a refused save sent is what is stored now: it landed, and
 * only its answer was lost. An answer the host cannot see counts as not landed.
 */
export function landed(body: SaveBody, read: ReplyRead): boolean {
  const { reply } = read;
  if (reply?.status !== body.status) return false;
  if (
    body.dietary !== undefined &&
    (body.dietary !== reply.dietary.trim() ||
      !sameSet(body.dietaryPresets ?? [], reply.dietaryPresets))
  ) {
    return false;
  }
  return (body.answers ?? []).every((sent) => {
    const stored = read.answers.find((answer) => answer.questionId === sent.questionId);
    if ("clear" in sent) return stored === undefined && read.hidden.length === 0;
    const { questionId: _question, rev: _rev, ...given } = sent;
    return stored !== undefined && sameValue(given, storedValue(stored));
  });
}

/**
 * What changed on file since the form's read, among the parts the host left
 * alone and can see. A change they cannot see is never named, only that there
 * was one.
 */
export function movedWords(before: ReplyForm, read: ReplyRead): string {
  const was = before.read;
  const parts: string[] = [];
  if (before.status === undefined && was?.reply?.status !== read.reply?.status) {
    parts.push("the status");
  }
  const untouched = before.dietaryText === undefined && before.dietaryPresets === undefined;
  if (
    untouched &&
    (was?.reply?.dietary !== read.reply?.dietary ||
      !sameSet(was?.reply?.dietaryPresets ?? [], read.reply?.dietaryPresets ?? []))
  ) {
    parts.push("the dietary requirements");
  }
  const { questions: wasAsked, answers: wasHeld } = was ?? { questions: [], answers: [] };
  const held = [...wasHeld, ...read.answers];
  for (const id of new Set(held.map(({ questionId }) => questionId))) {
    const old = wasHeld.find((answer) => answer.questionId === id);
    const now = read.answers.find((answer) => answer.questionId === id);
    const hid = (old === undefined ? was?.hidden : now === undefined ? read.hidden : [])?.length;
    const mine = !isPlusOne(before) || (old ?? now)?.guestId !== null;
    const value = (answer: HeldAnswer | undefined) => (answer ? storedValue(answer) : null);
    if (before.answers.has(id) || hid || !mine || sameValue(value(old), value(now))) continue;
    const question = [...read.questions, ...wasAsked].find((asked) => asked.id === id);
    parts.push(`the answer to ${quoted(question?.prompt ?? (now ?? old)?.prompt ?? "")}`);
  }
  if (parts.length === 0) {
    return "Something about this reply changed since you opened it. Please check it and save again.";
  }
  const [first = "", ...rest] = parts;
  const list = listOf([first.replace(/^t/, "T"), ...rest], "and");
  return `${list} changed since you opened this. Check the reply and save again.`;
}
