import { GUEST_RSVP_CONSENT, PLUS_ONE_RSVP_ATTESTATION } from "@cire/dietary";

import { isPlusOne } from "./plus-one";
import {
  about,
  answerItems,
  answerKey,
  holdsDietary,
  householdRows,
  nobodyMayCome,
  personRows,
  readAnswers,
  sameValue,
  shownRows,
  signerFor,
  storedValue,
  type AnswerForm,
  type AnswerItem,
  type AnswerRow,
  type AnswerValue,
  type Coverage,
  type Dietary,
} from "./rsvp-answers";
import type { FamilyMember, RsvpSummary, StoredReplies } from "./types";
import { isValidRsvpSaveResponse } from "./utils";

const SAVE_LIMIT_MS = 30_000;

type Status = RsvpSummary["status"];

/** One reply of a save's body, as `POST /api/rsvp` takes it. */
export interface ReplyItem {
  guestId: string;
  eventId: string;
  status: Status;
  dietary: string;
  dietaryPresets: readonly string[];
  dietaryConsent: boolean;
  dietaryAttestation?: string;
  dietaryAttestedName?: string;
  /** What the page has on file for each part of the reply left alone here. The
   *  API refuses the save when one is no longer what is stored, since the reply
   *  is stored whole. */
  unchanged?: { status?: Status; dietary?: string; dietaryPresets?: readonly string[] };
}

/** The body of `POST /api/rsvp`. */
export interface RsvpSaveBody {
  consentVersion: string;
  rsvps: readonly ReplyItem[];
  answers?: readonly AnswerItem[];
  memberGuestId?: string;
}

const dietaryOf = (row: RsvpSummary | undefined): Dietary => ({
  text: row?.dietary ?? "",
  presets: row?.dietaryPresets ?? [],
});

const typed = (text: string): string => (text.trim() === "" ? "" : text);

/** Whether two picks of dietary presets are the same ones, in any order. */
export function samePresets(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((key) => right.has(key));
}

const asStored = ({ text, presets }: Dietary): readonly string[] =>
  typed(text) === "" ? presets : [...presets, "other"];

const sameDietary = (a: Dietary, b: Dietary): boolean =>
  typed(a.text) === typed(b.text) && samePresets(asStored(a), asStored(b));

interface Touched {
  status: boolean;
  text: boolean;
  presets: boolean;
}

function touchedParts(form: AnswerForm, guestId: string): Touched {
  const row = form.onFile(guestId);
  const choice = form.choice(guestId);
  const given = form.dietary(guestId);
  const had = dietaryOf(row);
  return {
    status: choice !== null && choice !== row?.status,
    text: typed(given.text) !== typed(had.text),
    presets: !samePresets(given.presets, had.presets),
  };
}

/**
 * The people the tick has to be given for on this form: those it covers with no
 * consent on file that still stands, or with something given or changed here. A
 * record on file was given for what was stored then, so it never stands for a
 * value that is new.
 */
export function asksAnew(form: AnswerForm, { own, plusOnes, signer }: Coverage): string[] {
  const asked = [...own, ...plusOnes].filter((m) => {
    const id = m.guestId;
    if (form.onFile(id)?.consentCurrent !== true || m === signer) return true;
    const { text, presets } = touchedParts(form, id);
    if ((text || presets) && holdsDietary(form.dietary(id))) return true;
    return personRows(form, id).some((row) => row.held && row.changed);
  });
  return asked.map((m) => m.guestId);
}

const namedIn = ({ own, plusOnes }: Coverage): ReadonlySet<FamilyMember> =>
  new Set([...own, ...plusOnes]);

const answeredIn = (form: AnswerForm): FamilyMember[] =>
  form.members.filter((m) => form.choice(m.guestId) !== null);

function repliesSent(form: AnswerForm, covered: Coverage): FamilyMember[] {
  const named = namedIn(covered);
  const sent = answeredIn(form).filter((m) => {
    const touched = touchedParts(form, m.guestId);
    if (touched.status || m === covered.signer) return true;
    if (form.choice(m.guestId) !== "attending") return false;
    if (touched.text || touched.presets) return true;
    if (named.has(m) && form.onFile(m.guestId)?.consentCurrent !== true) return true;
    return personRows(form, m.guestId).some((row) => row.changed);
  });
  if (sent.length > 0 || !householdRows(form).some((row) => row.cleared)) return sent;
  const carrier = signerFor(form, covered.own) ?? answeredIn(form)[0];
  return carrier === undefined ? [] : [carrier];
}

function replyItem(
  form: AnswerForm,
  member: FamilyMember,
  eventId: string,
  consents: boolean,
): ReplyItem {
  const { guestId } = member;
  const status = form.choice(guestId)!;
  const attending = status === "attending";
  const given = form.dietary(guestId);
  const reply: ReplyItem = {
    guestId,
    eventId,
    status,
    dietary: attending ? typed(given.text) : "",
    dietaryPresets: attending ? given.presets : [],
    dietaryConsent: consents,
  };
  if (isPlusOne(member)) {
    reply.dietaryAttestation = consents ? PLUS_ONE_RSVP_ATTESTATION.version : "";
    reply.dietaryAttestedName = `${member.firstName} ${member.lastName}`.trim();
  }
  const touched = touchedParts(form, guestId);
  const had = dietaryOf(form.onFile(guestId));
  const unchanged: NonNullable<ReplyItem["unchanged"]> = {};
  if (!touched.status) unchanged.status = status;
  if (attending && !touched.text) unchanged.dietary = had.text;
  if (attending && !touched.presets) unchanged.dietaryPresets = had.presets;
  if (Object.keys(unchanged).length > 0) reply.unchanged = unchanged;
  return reply;
}

/**
 * What a save of this form sends, or null when nothing was given or changed
 * here. A reply goes only when the guest touched it: the status, the dietary
 * requirements or an answer, or the tick newly covers them. So does the reply of
 * the member behind a household answer, and, for a household answer cleared with
 * nothing else touched, one for it to go with. Another device may have changed
 * every other reply and answer, so none of them is sent.
 */
export function saveBody(
  form: AnswerForm,
  covered: Coverage,
  eventId: string,
): RsvpSaveBody | null {
  const sent = repliesSent(form, covered);
  if (sent.length === 0) return null;
  const named = namedIn(covered);
  const body: RsvpSaveBody = {
    consentVersion: GUEST_RSVP_CONSENT.version,
    rsvps: sent.map((m) => replyItem(form, m, eventId, named.has(m))),
  };
  const answers = answerItems(form);
  if (answers.length > 0) body.answers = answers;
  if (form.answeringAs !== null) body.memberGuestId = form.answeringAs;
  return body;
}

interface ExpectedReply {
  guestId: string;
  firstName: string;
  status: Status | null;
  /** The dietary requirements on show, for a guest who is coming. */
  dietary: Dietary | null;
  had: Dietary;
  touched: Touched;
}

/** What the form had on show when Save was pressed, as the save should leave
 *  it. */
export interface Expected {
  eventId: string;
  members: readonly FamilyMember[];
  replies: readonly ExpectedReply[];
  rows: readonly AnswerRow[];
}

/** {@link Expected} for a form as it stands. */
export function expectedAfter(form: AnswerForm, eventId: string): Expected {
  const replies = form.members.map(({ guestId, firstName }): ExpectedReply => {
    const row = form.onFile(guestId);
    const choice = form.choice(guestId);
    return {
      guestId,
      firstName,
      status: choice ?? row?.status ?? null,
      dietary: choice === "attending" ? form.dietary(guestId) : null,
      had: dietaryOf(row),
      touched: touchedParts(form, guestId),
    };
  });
  return { eventId, members: form.members, replies, rows: shownRows(form) };
}

const STATUS_WORDS = {
  attending: "Attending",
  declined: "Not attending",
  maybe: "Not decided",
} satisfies Record<Status, string>;

const rowFor = (now: StoredReplies, guestId: string, eventId: string): RsvpSummary | undefined =>
  now.rsvps.find((r) => r.guestId === guestId && r.eventId === eventId);

function valuesNow(now: StoredReplies, eventId: string): Map<string, AnswerValue> {
  const here = readAnswers(now.answers).filter((a) => a.eventId === eventId);
  return new Map(here.map((a) => [answerKey(a.questionId, a.guestId), storedValue(a)]));
}

function dietaryMoved(
  { dietary, had, touched }: ExpectedReply,
  now: Dietary,
  which: "all" | "untouched",
): boolean {
  if (dietary === null) return false;
  if (which === "all") return !sameDietary(dietary, now);
  if (!touched.text && typed(had.text) !== typed(now.text)) return true;
  return !touched.presets && !samePresets(asStored(had), asStored(now));
}

/**
 * What to tell the guest when the replies and answers on file are not the ones
 * the form had on show: another device gave, changed or removed one while this
 * page was open. One sentence for each, naming the person. `untouched` looks
 * only at what was left alone here, for a save that has not landed. A person
 * whose reply itself moved gets that sentence alone.
 */
export function whatMoved(
  expected: Expected,
  now: StoredReplies,
  which: "all" | "untouched",
  closed = false,
): string[] {
  const { eventId, members, replies, rows } = expected;
  const meanwhile = "while this page was open.";
  const then = (advice: string) => (closed ? meanwhile : `${meanwhile} ${advice}`);
  const lines: string[] = [];
  const moved = new Set<string>();
  for (const reply of replies) {
    const row = rowFor(now, reply.guestId, eventId);
    const status = row?.status ?? null;
    if (status !== reply.status && (which === "all" || !reply.touched.status)) {
      moved.add(reply.guestId);
      const change = status === null ? "removed" : `changed to ${STATUS_WORDS[status]}`;
      lines.push(`${reply.firstName}'s reply was ${change} ${then("Please check it.")}`);
    } else if (dietaryMoved(reply, dietaryOf(row), which)) {
      const what = `${reply.firstName}'s dietary requirements were changed`;
      lines.push(`${what} ${then("Please check them.")}`);
    }
  }
  const values = valuesNow(now, eventId);
  const gone = nobodyMayCome(members, (id) => rowFor(now, id, eventId)?.status);
  let householdGone = false;
  for (const row of rows) {
    if (which === "untouched" && row.changed) continue;
    if (row.guestId !== null && moved.has(row.guestId)) continue;
    const value = values.get(row.key) ?? null;
    if (sameValue(value, row.expected)) continue;
    if (value !== null) {
      lines.push(`${about(row)}: this answer was changed ${then("Please check it.")}`);
    } else if (row.guestId === null && gone) {
      householdGone = true;
    } else {
      lines.push(`${about(row)}: this answer was removed ${then("Please add it again.")}`);
    }
  }
  if (householdGone) {
    lines.push(
      "Your household's answers were removed, because nobody from your household is coming.",
    );
  }
  return lines;
}

/** Whether everything a save sent is what is stored, for a save whose own
 *  response never came. */
export function saveStands(body: RsvpSaveBody, now: StoredReplies): boolean {
  const replies = body.rsvps.every((sent) => {
    const row = rowFor(now, sent.guestId, sent.eventId);
    if (row?.status !== sent.status) return false;
    if (sent.dietaryConsent && row.consentCurrent !== true) return false;
    if (sent.status !== "attending") return true;
    return sameDietary({ text: sent.dietary, presets: sent.dietaryPresets }, dietaryOf(row));
  });
  if (!replies) return false;
  const values = valuesNow(now, body.rsvps[0]?.eventId ?? "");
  return (body.answers ?? []).every((sent) => {
    const value = values.get(answerKey(sent.questionId, sent.guestId ?? null)) ?? null;
    return sameValue(value, sentValue(sent));
  });
}

function sentValue(sent: AnswerItem): AnswerValue | null {
  if ("optionId" in sent) return { optionId: sent.optionId };
  if ("textValue" in sent) return { textValue: sent.textValue };
  return "boolValue" in sent ? { boolValue: sent.boolValue } : null;
}

/** How a save ended. `unknown`: it may have landed, and nothing said so. */
export type SaveOutcome =
  | { kind: "stored"; now: StoredReplies }
  | { kind: "refused"; status: number; code: string | undefined }
  | { kind: "unknown"; why: "lost" | "failed" | "unreadable" };

function readSave(data: unknown, body: RsvpSaveBody): StoredReplies | null {
  if (!isValidRsvpSaveResponse(data)) return null;
  const now: StoredReplies = { rsvps: data.rsvps };
  if ("answers" in data) now.answers = data.answers;
  const all = body.rsvps.every((sent) => rowFor(now, sent.guestId, sent.eventId) !== undefined);
  return all ? now : null;
}

async function failureCode(res: Response): Promise<string | undefined> {
  const data: unknown = await res.json().catch(() => null);
  if (typeof data !== "object" || data === null || !("error" in data)) return undefined;
  return typeof data.error === "string" ? data.error : undefined;
}

/**
 * Sends a save once. It is never retried, and ends as `unknown` after 30
 * seconds, or on a 200 that does not carry every reply the save sent.
 */
export async function postSave(apiUrl: string, body: RsvpSaveBody): Promise<SaveOutcome> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/api/rsvp`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SAVE_LIMIT_MS),
    });
  } catch {
    return { kind: "unknown", why: "lost" };
  }
  if (res.status >= 500) return { kind: "unknown", why: "failed" };
  if (res.status !== 200) {
    return { kind: "refused", status: res.status, code: await failureCode(res) };
  }
  const now = readSave(await res.json().catch(() => null), body);
  return now === null ? { kind: "unknown", why: "unreadable" } : { kind: "stored", now };
}
