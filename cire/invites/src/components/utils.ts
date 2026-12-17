import type {
  AccountLinkState,
  ClaimResult,
  MemberEmail,
  MemberMail,
  RsvpSummary,
  SignedInAccount,
} from "./types";

function isDressSwatch(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (!("name" in value) || typeof value.name !== "string") return false;
  return "color" in value && typeof value.color === "string";
}

// WARNING: requiring a new field here rejects every claim and save whenever this site deploys before cire-api.
function isRsvpSummary(r: unknown): r is RsvpSummary {
  if (typeof r !== "object" || r === null) return false;
  if (!("guestId" in r) || typeof r.guestId !== "string") return false;
  if (!("eventId" in r) || typeof r.eventId !== "string") return false;
  if (!("status" in r)) return false;
  if (r.status !== "attending" && r.status !== "declined" && r.status !== "maybe") return false;
  if (!("dietary" in r) || typeof r.dietary !== "string") return false;
  if ("dietaryPresets" in r) {
    if (!Array.isArray(r.dietaryPresets)) return false;
    if (!r.dietaryPresets.every((preset: unknown) => typeof preset === "string")) return false;
  }
  if ("dietaryConsentCurrent" in r && typeof r.dietaryConsentCurrent !== "boolean") return false;
  if ("submittedBy" in r && r.submittedBy !== null) {
    const by = r.submittedBy;
    if (typeof by !== "object" || by === null) return false;
    if (!("guestId" in by) || typeof by.guestId !== "string") return false;
    if (!("firstName" in by) || typeof by.firstName !== "string") return false;
  }
  return true;
}

function readSignedInAccount(value: unknown): SignedInAccount | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const nullableString = (v: unknown): v is string | null => v === null || typeof v === "string";
  if (!("displayName" in value) || !nullableString(value.displayName)) return undefined;
  if (!("handle" in value) || !nullableString(value.handle)) return undefined;
  if (!("avatarUrl" in value) || !nullableString(value.avatarUrl)) return undefined;
  if (!("matchesMember" in value) || typeof value.matchesMember !== "boolean") return undefined;
  return {
    displayName: value.displayName,
    handle: value.handle,
    avatarUrl: value.avatarUrl,
    matchesMember: value.matchesMember,
  };
}

/**
 * The household member step as a claim payload carries it: `null` when the
 * step is off (the field is absent or malformed), else the chosen member's id
 * or `null` for none yet. A bad value costs the household the step, never the
 * invite.
 */
export function readMember(value: ClaimResult): { guestId: string | null } | null {
  if (!("member" in value) || value.member === undefined) return null;
  const member = value.member;
  if (member === null) return { guestId: null };
  if (typeof member !== "object" || !("guestId" in member)) return null;
  return typeof member.guestId === "string" ? { guestId: member.guestId } : null;
}

function readEmail(value: unknown): MemberEmail | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("address" in value) || typeof value.address !== "string") return null;
  if (!("source" in value)) return null;
  const source = value.source;
  if (source !== "guest" && source !== "organiser_attested") return null;
  return { address: value.address, source };
}

/**
 * A member's address and where their wedding emails go, from anything the API
 * answers that carries `email` and `delivery`: the payload's `member`, a saved
 * address, an ended link. Each is null when absent, malformed or not one this
 * build knows.
 */
export function readMail(value: unknown): MemberMail {
  if (typeof value !== "object" || value === null) return { email: null, delivery: null };
  const delivery = "delivery" in value ? value.delivery : null;
  return {
    email: "email" in value ? readEmail(value.email) : null,
    delivery:
      delivery === "account" || delivery === "stopped" || delivery === "unsubscribed"
        ? delivery
        : null,
  };
}

/**
 * The chosen member's mail. Optional and unproven: neither the claim guard nor
 * `readMember` looks at it, so a malformed value costs only what the email box
 * says, never the member step or the invite.
 */
export function readMemberMail(value: ClaimResult | null): MemberMail {
  return readMail(value?.member);
}

/**
 * The account-link state a claim payload carries, when linking is offered to
 * the household; `null` otherwise.
 *
 * `null` covers every reason there is no box to draw: the API left the field
 * out (a site that deployed before its API), linking is off for the
 * household, or the value is malformed or a shape this build does not know.
 * The claim guard deliberately does not check this field, so none of these
 * ever costs the household its invite — only the optional box.
 */
export function readAccountLink(value: unknown): AccountLinkState | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("enabled" in value) || value.enabled !== true) return null;
  if (!("signedIn" in value) || typeof value.signedIn !== "boolean") return null;
  if (!("linkedGuestIds" in value) || !Array.isArray(value.linkedGuestIds)) return null;
  const ids: unknown[] = value.linkedGuestIds;
  const linkedGuestIds = ids.filter((id): id is string => typeof id === "string");
  if (linkedGuestIds.length !== ids.length) return null;
  const account = "account" in value ? readSignedInAccount(value.account) : undefined;
  return account
    ? { signedIn: value.signedIn, linkedGuestIds, account }
    : { signedIn: value.signedIn, linkedGuestIds };
}

/** The body of a 200 from `POST /api/rsvp`: the household's rows after the write. */
export function isValidRsvpSaveResponse(data: unknown): data is { rsvps: RsvpSummary[] } {
  if (typeof data !== "object" || data === null) return false;
  return "rsvps" in data && Array.isArray(data.rsvps) && data.rsvps.every(isRsvpSummary);
}

// WARNING: requiring a new field here signs every household out whenever this site deploys before cire-api.
export function isValidClaimResponse(data: unknown): data is ClaimResult {
  if (typeof data !== "object" || data === null) return false;
  if (!("publicId" in data) || typeof data.publicId !== "string") return false;
  if (!("familyName" in data) || typeof data.familyName !== "string") return false;
  if (!("members" in data) || !Array.isArray(data.members)) return false;
  if (!("events" in data) || !Array.isArray(data.events)) return false;
  if (!("rsvps" in data) || !Array.isArray(data.rsvps)) return false;
  const membersValid = data.members.every((m: unknown) => {
    if (typeof m !== "object" || m === null) return false;
    if (!("guestId" in m) || typeof m.guestId !== "string") return false;
    if (!("firstName" in m) || typeof m.firstName !== "string") return false;
    if (!("lastName" in m) || typeof m.lastName !== "string") return false;
    if ("plusOneAllowed" in m && typeof m.plusOneAllowed !== "boolean") return false;
    if ("plusOneOf" in m && m.plusOneOf !== null && typeof m.plusOneOf !== "string") return false;
    return "eventIds" in m && Array.isArray(m.eventIds);
  });
  if (!membersValid) return false;
  if (!data.rsvps.every(isRsvpSummary)) return false;
  return data.events.every((e: unknown) => {
    if (typeof e !== "object" || e === null) return false;
    if (!("id" in e) || typeof e.id !== "string") return false;
    if (!("name" in e) || typeof e.name !== "string") return false;
    if (!("startAt" in e) || typeof e.startAt !== "string") return false;
    if (!("endAt" in e) || typeof e.endAt !== "string") return false;
    if (!("timezone" in e) || typeof e.timezone !== "string") return false;
    if (!("address" in e) || (e.address !== null && typeof e.address !== "string")) return false;
    if ("venueName" in e && e.venueName !== null && typeof e.venueName !== "string") return false;
    if ("gettingThere" in e && e.gettingThere !== null && typeof e.gettingThere !== "string") {
      return false;
    }
    if (
      "guestPolicyNote" in e &&
      e.guestPolicyNote !== null &&
      typeof e.guestPolicyNote !== "string"
    ) {
      return false;
    }
    if (
      "childrenPolicy" in e &&
      e.childrenPolicy !== null &&
      typeof e.childrenPolicy !== "string"
    ) {
      return false;
    }
    if ("plusOnePolicy" in e && e.plusOnePolicy !== null && typeof e.plusOnePolicy !== "string") {
      return false;
    }
    if (!("dressCodeDescription" in e)) return false;
    if (e.dressCodeDescription !== null && typeof e.dressCodeDescription !== "string") return false;
    if (!("dressCodePalette" in e)) return false;
    if (e.dressCodePalette !== null) {
      if (!Array.isArray(e.dressCodePalette)) return false;
      if (!e.dressCodePalette.every(isDressSwatch)) return false;
    }
    if (!("pinterestUrl" in e) || (e.pinterestUrl !== null && typeof e.pinterestUrl !== "string")) {
      return false;
    }
    if (!("mapsUrl" in e) || (e.mapsUrl !== null && typeof e.mapsUrl !== "string")) return false;
    if (!("sortOrder" in e) || typeof e.sortOrder !== "number") return false;
    return true;
  });
}

/**
 * "Ana", "Ana and Ravi", "Ana, Ravi and Tom".
 *
 * The consent wording has to name whose data it authorises: a box reading only
 * "the dietary requirements above" leaves a guest ticking on behalf of people it
 * does not identify, which is the opposite of the specificity Art. 9(2)(a) asks
 * for.
 */
export function formatNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
