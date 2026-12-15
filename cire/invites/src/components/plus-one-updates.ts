import { nobodyMayCome, readAnswers } from "./rsvp-answers";
import type { ClaimResult, FamilyMember, PlusOneSaved, RsvpSummary } from "./types";

/** The plus-one `inviterId` brought, if one is named. */
export function plusOneOf(
  members: readonly FamilyMember[],
  inviterId: string,
): FamilyMember | undefined {
  return members.find((m) => m.plusOneOf === inviterId);
}

/**
 * Whether any event this person is invited to still has no reply for them —
 * what the prompt reminds the household of once a plus-one is named, since
 * the Respond button's tick does not wait for a plus-one's reply.
 */
export function hasUnansweredEvents(
  member: Pick<FamilyMember, "guestId" | "eventIds">,
  rsvps: readonly Pick<RsvpSummary, "guestId" | "eventId">[],
): boolean {
  return member.eventIds.some(
    (eventId) => !rsvps.some((r) => r.guestId === member.guestId && r.eventId === eventId),
  );
}

interface Household {
  members: readonly FamilyMember[];
  rsvps: readonly RsvpSummary[];
  answers?: unknown;
}

function without(
  household: Household,
  guestId: string,
): Pick<ClaimResult, "members" | "rsvps" | "answers"> {
  const members = household.members.filter((m) => m.guestId !== guestId);
  const rsvps = household.rsvps.filter((r) => r.guestId !== guestId);
  if (household.answers === undefined) return { members, rsvps };
  const answers = readAnswers(household.answers).filter((a) => {
    if (a.guestId !== null) return a.guestId !== guestId;
    const invited = members.filter((m) => m.eventIds.includes(a.eventId));
    const status = (id: string) =>
      rsvps.find((r) => r.guestId === id && r.eventId === a.eventId)?.status;
    return !nobodyMayCome(invited, status);
  });
  return { members, rsvps, answers };
}

/**
 * The household after a plus-one was named or renamed.
 *
 * A new plus-one sits straight after the member who brought them, as the claim
 * payload lists them. A rename keeps their place. If the server's plus-one is
 * not the one this page shows — another device removed ours and named someone
 * else — ours goes, as a removal takes them ({@link withPlusOneRemoved}), and
 * the server's takes the place.
 *
 * Dietary requirements and answers were given for the person named then, so the
 * page drops its copy of both when the server's name is not the one it showed,
 * or when the server says it cleared them. The name decides because the answer
 * that said "cleared" may be the one that was lost. Each reply's status stays.
 */
export function withPlusOneSaved(result: ClaimResult, saved: PlusOneSaved): ClaimResult {
  const { plusOne } = saved;
  const { guestId } = plusOne;
  const member: FamilyMember = {
    guestId,
    firstName: plusOne.firstName,
    lastName: plusOne.lastName,
    nickname: null,
    eventIds: plusOne.eventIds,
    plusOneAllowed: false,
    plusOneOf: plusOne.plusOneOf,
  };

  const shown = plusOneOf(result.members, plusOne.plusOneOf);
  const before = shown && shown.guestId !== guestId ? without(result, shown.guestId) : result;
  const after = result.members.findIndex((m) => m.guestId === plusOne.plusOneOf) + 1;
  const last = after === 0 ? result.members.length : after;
  const members = before.members.filter((m) => m.guestId !== guestId);
  members.splice(shown ? result.members.indexOf(shown) : last, 0, member);

  const same = shown !== undefined && isSamePerson(shown, plusOne);
  const dietary = !same || saved.dietaryCleared === true;
  const answered = !same || saved.answersCleared === true;
  if (!dietary && !answered) return { ...result, ...before, members };

  const rsvps = before.rsvps.map((r): RsvpSummary => {
    if (r.guestId !== guestId) return r;
    return {
      guestId,
      eventId: r.eventId,
      status: r.status,
      dietary: dietary ? "" : r.dietary,
      dietaryPresets: dietary ? [] : r.dietaryPresets,
      consentCurrent: false,
      submittedBy: r.submittedBy,
    };
  });
  const next: ClaimResult = { ...result, ...before, members, rsvps };
  if (answered && before.answers !== undefined) {
    next.answers = readAnswers(before.answers).filter((a) => a.guestId !== guestId);
  }
  return next;
}

/** Whether a plus-one the server answered with is the person the page showed:
 *  the same guest, under the same name. */
export function isSamePerson(
  shown: Pick<FamilyMember, "guestId" | "firstName" | "lastName">,
  now: Pick<FamilyMember, "guestId" | "firstName" | "lastName">,
): boolean {
  return (
    shown.guestId === now.guestId &&
    shown.firstName === now.firstName &&
    shown.lastName === now.lastName
  );
}

/**
 * The household after the plus-one `inviterId` brought was removed: they go,
 * with their replies and answers, as the server's cascade takes them. So does
 * an answer the household gave for an event nobody of it may come to now
 * (`settleHousehold` in `cire/api/src/services/rsvp-answers.ts`).
 */
export function withPlusOneRemoved(result: ClaimResult, inviterId: string): ClaimResult {
  const gone = plusOneOf(result.members, inviterId);
  return gone ? { ...result, ...without(result, gone.guestId) } : result;
}

/** Whether {@link withPlusOneRemoved} takes an answer the household gave as a
 *  whole, which the prompt says before it asks. */
export function removalTakesHousehold(household: Household, inviterId: string): boolean {
  const gone = plusOneOf(household.members, inviterId);
  if (!gone) return false;
  const given = (answers: unknown) => readAnswers(answers).filter((a) => a.guestId === null).length;
  return given(without(household, gone.guestId).answers) < given(household.answers);
}

/**
 * What to tell the household when the API refuses a plus-one change. Each
 * says what happened and what to do next; the API's `error` code tells apart
 * the refusals that share a status.
 */
export function plusOneRefusalMessage(status: number, code: string | undefined): string {
  switch (status) {
    case 400:
      return "That name can't be saved. Please check the name — it needs at least one letter — and try again.";
    case 401:
      return "Your session expired. Please re-enter your code.";
    case 403:
      if (code === "rsvp_closed") {
        return "RSVPs have closed, so guests can no longer be changed. Please contact the couple directly.";
      }
      if (code === "plus_one_not_allowed") {
        return "Bringing a guest isn't open to you on this invitation. Please contact the couple.";
      }
      return "This invitation can't change guests any more. Please re-enter your code.";
    case 404:
      return "Your invitation has changed since you opened it. Please reload the page.";
    case 409:
      if (code === "guest_capacity") {
        return "The guest list is full, so a guest can't be added. Please contact the couple.";
      }
      return "A guest can't bring a guest of their own.";
    case 413:
      return "That name is too long. Please use a shorter one.";
    case 429:
      return "Too many requests. Please try again in a moment.";
    default:
      return "Something went wrong. Please try again.";
  }
}

/**
 * The body of a 200 from `PUT /api/plus-one/:guestId`: everything the page
 * needs to place the plus-one beside the member who brought them.
 */
export function isValidPlusOneSaveResponse(data: unknown): data is PlusOneSaved {
  if (typeof data !== "object" || data === null) return false;
  if (!("created" in data) || typeof data.created !== "boolean") return false;
  if ("dietaryCleared" in data && typeof data.dietaryCleared !== "boolean") return false;
  if ("answersCleared" in data && typeof data.answersCleared !== "boolean") return false;
  if (!("plusOne" in data)) return false;
  const p = data.plusOne;
  if (typeof p !== "object" || p === null) return false;
  if (!("guestId" in p) || typeof p.guestId !== "string") return false;
  if (!("firstName" in p) || typeof p.firstName !== "string") return false;
  if (!("lastName" in p) || typeof p.lastName !== "string") return false;
  if (!("plusOneOf" in p) || typeof p.plusOneOf !== "string") return false;
  if (!("eventIds" in p) || !Array.isArray(p.eventIds)) return false;
  return p.eventIds.every((id: unknown) => typeof id === "string");
}
