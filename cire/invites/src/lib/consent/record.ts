import {
  CATEGORY_META,
  CONSENT_CATEGORIES,
  type ConsentCategory,
  isConsentCategory,
  isRequiredCategory,
} from "@cire/ui/consent-categories";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";

/**
 * Storage-shape version. Bump ONLY when the record's structure changes in a way
 * `decodeConsentRecord` can't read; a mismatch discards the record and re-asks.
 */
export const CONSENT_RECORD_VERSION = 1;

/**
 * Policy version — bump when the set of vendors or what they do materially
 * changes, which invalidates previously-given consent because that consent was
 * never *informed* about the newcomer. A guest who agreed to a Pinterest embed
 * has not thereby agreed to whatever we add next month.
 *
 * A new category alone needs no bump. A record that does not name it reads as
 * off for it ({@link normaliseGrants}), so no earlier answer is used for the
 * newcomer, and a bump would throw away every stored refusal.
 *
 * Format is a plain date string so it's obvious from a stored cookie when the
 * guest's decision was taken against which disclosure. Bumping re-prompts
 * everyone exactly once, which is the intended cost.
 */
export const CONSENT_POLICY_VERSION = "2026-10-08";

export type ConsentGrants = Record<ConsentCategory, boolean>;

/**
 * The consent record — what we persist, and the rules for reading it back.
 *
 * Deliberately a plain, versioned, self-describing object rather than a bag of
 * booleans: a stored decision has to survive us changing our minds about the
 * category list, and it has to be possible to tell "this guest refused
 * everything" apart from "this guest has never been asked". That distinction is
 * the whole point — the first must never re-prompt, the second always must.
 * `null` (no record) means unasked; a record with every optional grant `false`
 * means refused, and is a decision we are obliged to keep honouring.
 *
 * Three distinct grant maps exist so the states are never conflated:
 * {@link defaultGrants} (the floor), {@link preDecisionGrants} (unasked — the
 * categories' own defaults: the floor and the visit count), and
 * {@link allGrants} (accept-all).
 */
export interface ConsentRecord {
  /** {@link CONSENT_RECORD_VERSION} at the time of writing. */
  readonly v: number;
  /** {@link CONSENT_POLICY_VERSION} the guest decided against. */
  readonly policy: string;
  /** ISO-8601 timestamp of the decision — the GDPR Art. 7(1) audit trail. */
  readonly decidedAt: string;
  readonly grants: ConsentGrants;
}

/**
 * THE FLOOR: required categories on, everything else off.
 *
 * Two distinct jobs, both of which must stay at the floor no matter what the
 * pre-decision defaults say:
 *
 *  1. What "Reject all" writes. A refusal means required-only, always.
 *  2. What applies BEFORE the stored decision has been read. A guest who
 *     previously refused must not get one third-party load in the window
 *     between first paint and the cookie being parsed — so the pre-hydration
 *     state is the floor, not {@link preDecisionGrants}.
 *
 * It is not the no-decision state: see {@link preDecisionGrants}. Conflating
 * them would turn "counting is on by default" into "we also ignore refusals for
 * a few milliseconds".
 */
export function defaultGrants(): ConsentGrants {
  return Object.fromEntries(
    CONSENT_CATEGORIES.map((category) => [category, isRequiredCategory(category)]),
  ) as ConsentGrants;
}

/**
 * What applies to a guest who has been shown the prompt but has not decided:
 * each category's `defaultGranted` (see `@cire/ui/consent-categories`). That is
 * the floor and the visit count, which runs until the guest switches it off. It
 * must never be substituted for the pre-hydration state, where we do not yet
 * know whether a refusal is on file, or for a stored answer we cannot use.
 */
export function preDecisionGrants(): ConsentGrants {
  return Object.fromEntries(
    CONSENT_CATEGORIES.map((category) => [category, CATEGORY_META[category].defaultGranted]),
  ) as ConsentGrants;
}

/** Every category on. Used by "Accept all". */
export function allGrants(): ConsentGrants {
  return Object.fromEntries(
    CONSENT_CATEGORIES.map((category) => [category, true]),
  ) as ConsentGrants;
}

/**
 * Coerce arbitrary/partial input into a complete, trustworthy grant map:
 * unknown keys dropped, non-booleans treated as `false`, missing categories
 * defaulted off, and required categories forced ON no matter what was passed.
 * Every path into the store funnels through here, so neither a stale cookie nor
 * a caller mistake can produce a record that switches off a necessary category.
 */
export function normaliseGrants(input: unknown): ConsentGrants {
  const grants = defaultGrants();
  if (typeof input !== "object" || input === null) return grants;

  const entries: readonly (readonly [string, unknown])[] = Object.entries(input);

  for (const [key, value] of entries) {
    if (!isConsentCategory(key)) continue;
    if (isRequiredCategory(key)) continue;
    grants[key] = value === true;
  }
  return grants;
}

/** Build a record stamped with the current versions and `now`. */
export function makeConsentRecord(grants: ConsentGrants, now: number): ConsentRecord {
  return {
    v: CONSENT_RECORD_VERSION,
    policy: CONSENT_POLICY_VERSION,
    decidedAt: epochMillisecondsToIso(now),
    grants: normaliseGrants(grants),
  };
}

/** Serialise for storage. URI-encoded so it is safe as a cookie value. */
export function encodeConsentRecord(record: ConsentRecord): string {
  return encodeURIComponent(JSON.stringify(record));
}

const MAX_TIMESTAMP_LENGTH = 40;

function isPlausibleTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_TIMESTAMP_LENGTH) return false;
  return !Number.isNaN(isoToEpochMilliseconds(value));
}

/**
 * Parse a stored record back, or `null` if it cannot be trusted.
 *
 * Returns `null` — meaning "ask again" — for:
 * malformed/undecodable input, a structure-version mismatch, a policy version
 * other than the current one, and an implausible `decidedAt`. The policy check is the one that matters:
 * it is what guarantees a guest is re-asked after the vendor list changes,
 * instead of us silently reusing consent given for a smaller disclosure.
 */
export function decodeConsentRecord(raw: string | null | undefined): ConsentRecord | null {
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(raw));
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const candidate = parsed as Partial<ConsentRecord>;

  if (candidate.v !== CONSENT_RECORD_VERSION) return null;
  if (candidate.policy !== CONSENT_POLICY_VERSION) return null;
  if (!isPlausibleTimestamp(candidate.decidedAt)) return null;

  return {
    v: CONSENT_RECORD_VERSION,
    policy: CONSENT_POLICY_VERSION,
    decidedAt: candidate.decidedAt,
    grants: normaliseGrants(candidate.grants),
  };
}

/**
 * Is `category` granted by this record?
 *
 * A `null` record — never asked, or one we refused to trust — falls back to
 * {@link preDecisionGrants}, the pre-decision defaults. Callers that have not
 * yet READ the stored record, or that found one they cannot use, must not take
 * this path; see `store.ts`, which holds both at the floor instead.
 */
export function isGranted(record: ConsentRecord | null, category: ConsentCategory): boolean {
  if (!record) return preDecisionGrants()[category];
  return record.grants[category] === true;
}

/**
 * Does this stored value refuse the visit count, as against saying nothing
 * about it? It refuses when it says `visits: false`, or when it allows no
 * optional thing at all: a guest who refused everything refused this too. A
 * record that allowed something and does not name `visits` still reads as off,
 * but its guest was not asked, so it is not a refusal to keep.
 *
 * Answers for a record under another policy as well, which
 * {@link decodeConsentRecord} discards.
 */
export function refusesVisitCount(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const stored = JSON.parse(decodeURIComponent(raw)) as Partial<ConsentRecord> | null;
    const grants = stored?.grants;
    if (typeof grants !== "object" || grants === null) return false;
    if (grants.visits === false) return true;
    return Object.entries(grants).every(([key, value]) => key === "necessary" || value !== true);
  } catch {
    return false;
  }
}
