import {
  families,
  guestAccountLinks,
  guests,
  events,
  guestEvents,
  rsvps,
  weddingInviteCustomisations,
  weddings,
} from "@cire/db";
import { parsePresets } from "@cire/dietary";
import { isSafeCssColor } from "@cire/theme";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { eq, and, asc, count, getTableColumns, inArray, ne, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect, Data, type Types } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";
import { memberStepOn } from "../lib/account-linking";
import { eventsByStart, startOrder } from "../lib/event-order";
import { resolveRsvpDeadline } from "../lib/rsvp-deadline";
import {
  measureClaimLookup,
  metricAccountLinkMatch,
  metricClaimAttempt,
  metricInviteOpened,
} from "../metrics";
import type { AccountLinkMatchResult } from "../metrics";
import type {
  AccountLinkState,
  ClaimResponse,
  OrganiserGuestRow,
  OrganiserHouseholdRow,
  DressSwatch,
  EventQuestion,
} from "../schemas/claim";
import type { ChildrenPolicy, EventPlace, PlusOnePolicy, RunOfShowItem } from "../schemas/import";
import { decodeCrop, type ImageCrop } from "../schemas/invite";
import { type LinkFacts, linkStateFor, readLinkFacts } from "./account-link";
import {
  accountStoppedSeat,
  ADDRESS_STOP,
  storedAddressStops,
  unsubscribedSeat,
} from "./email-suppression";
import { eventImagePath, versionFromKey } from "./event-image";
import { type MemberMail, memberMailColumns, memberMailFrom } from "./guest-email";
import { inviteFaqService } from "./invite-faq";
import type { OsnAccountResolver, OsnProfileDisplayResolver } from "./osn-bridge";
import { isConsentCurrent, withoutSubmitter } from "./rsvp";
import {
  decodeGuestAnswers,
  decodeGuestQuestions,
  guestAnswersJson,
  guestQuestionsJson,
} from "./rsvp-answers";
import { runOfShowColumn, runOfShowFrom } from "./run-of-show";

export class InvalidCredentials extends Data.TaggedError("InvalidCredentials") {}

/**
 * Defence-in-depth: drop any stored URL whose scheme isn't http(s) so a
 * legacy row written before the CSV-import scheme check can't smuggle a
 * `javascript:` href into the organiser UI. Exported for the events CSV
 * export, which surfaces the same stored URLs.
 */
export function safeHttpUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

function isDressSwatch(value: unknown): value is DressSwatch {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "color" in value &&
    typeof value.color === "string"
  );
}

/** The result of {@link decodePalette}: the swatches, plus whether the stored
 * JSON was unusable (so the caller can log the offending event id). */
interface DecodedPalette {
  palette: readonly DressSwatch[] | null;
  malformed: boolean;
}

/**
 * Decode the JSON-encoded `dress_code_palette` column. Returns `palette: null`
 * + `malformed: true` so the caller can emit a structured log line referencing
 * the offending event id (kept out of this pure helper to preserve testability
 * and avoid threading Effect through every call site). Exported for the events
 * CSV export, which renders the same swatches as text.
 */
export function decodePalette(raw: string | null): DecodedPalette {
  if (!raw) return { palette: null, malformed: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { palette: null, malformed: true };
  }
  if (!Array.isArray(parsed)) return { palette: null, malformed: true };
  const out: DressSwatch[] = [];
  for (const item of parsed) {
    // WARNING: copy each field by name: pushing the stored object whole lets an extra key reach the guest.
    if (isDressSwatch(item) && isSafeCssColor(item.color)) {
      out.push({ name: item.name, color: item.color });
    }
  }
  return { palette: out, malformed: false };
}

function eventImageUrl(slug: string, eventId: string, key: string | null): string | null {
  return key ? eventImagePath(slug, eventId, versionFromKey(key)) : null;
}

function eventImageCrop(key: string | null, raw: string | null): ImageCrop | null {
  return key ? decodeCrop(raw) : null;
}

/**
 * The household in its sort order, each plus-one moved to sit right after the
 * member who brought them. A plus-one's own `sort_order` is a copy of their
 * inviter's taken when they were named, and a later reorder of the household
 * does not touch it, so placement goes by the link rather than by that number.
 * A plus-one whose inviter is somehow not in the list keeps its place.
 */
export function withPlusOnesAfterInviters<T extends { guestId: string; plusOneOf: string | null }>(
  members: readonly T[],
): T[] {
  const present = new Set(members.map((m) => m.guestId));
  const placed = members.filter((m) => m.plusOneOf === null || !present.has(m.plusOneOf));
  const byInviter = new Map(
    members.flatMap((m) =>
      m.plusOneOf !== null && present.has(m.plusOneOf) ? [[m.plusOneOf, m] as const] : [],
    ),
  );
  return placed.flatMap((m) => {
    const plusOne = byInviter.get(m.guestId);
    return plusOne ? [m, plusOne] : [m];
  });
}

type FamilyRow = typeof families.$inferSelect;

/**
 * What the claim payload needs to report the household's account-link state.
 * The route builds it from the request, since both halves come from there.
 */
export interface AccountLinkGate {
  /** Whether linking is offered to this household. Never rejects. */
  enabledFor(familyId: string): Promise<boolean>;
  /** The raw `cire_org_session` token on this request, or null. */
  osnSessionToken: string | null;
  /**
   * The member this request's household session already chose, or null. A
   * fresh claim passes null.
   */
  memberGuestId?: string | null;
  /**
   * False where the session took no member just now: the payload names nobody
   * then, a household of one included.
   */
  chooseOnlyMember?: boolean;
  /** Resolves a profile to its account, to compare a sign-in with a link. */
  resolveAccountId?: OsnAccountResolver;
  /** Hosts a profile picture may load from. */
  avatarOrigins?: readonly string[];
  /** Refreshes the sign-in's profile from OSN before the box shows it; uncached. */
  resolveProfileDisplays?: OsnProfileDisplayResolver | undefined;
  /** Weddings whose member step rides the linking flag (`memberStepOn`). */
  memberStepExcludedWeddings?: ReadonlySet<string>;
}

const LINKING_OFF: AccountLinkState = { enabled: false };

const ACCOUNT_LINK_FLAG_WAIT = "250 millis";

function accountLinkState(
  family: FamilyRow,
  gate: AccountLinkGate | undefined,
): Effect.Effect<LinkStateRead, never, DbService> {
  const off: LinkStateRead = { state: LINKING_OFF, facts: null };
  if (!gate || family.kind === "host") return Effect.succeed(off);
  return Effect.promise(() => gate.enabledFor(family.id)).pipe(
    Effect.timeoutOrElse({
      duration: ACCOUNT_LINK_FLAG_WAIT,
      orElse: () =>
        Effect.logWarning("account-linking flag timed out; reporting linking off").pipe(
          Effect.as(false),
        ),
    }),
    Effect.flatMap((on): Effect.Effect<LinkStateRead, never, DbService> =>
      on
        ? readLinkFacts(family.id, gate.osnSessionToken).pipe(
            Effect.flatMap((facts) =>
              linkStateFor(facts, {
                guestId: gate.memberGuestId ?? null,
                resolveAccountId: gate.resolveAccountId,
                avatarOrigins: gate.avatarOrigins,
                resolveProfileDisplays: gate.resolveProfileDisplays,
              }).pipe(Effect.map((state) => ({ state, facts }))),
            ),
          )
        : Effect.succeed(off),
    ),
    Effect.catchCause(() =>
      Effect.logWarning("account link state unavailable; reporting linking off").pipe(
        Effect.as(off),
      ),
    ),
  );
}

interface LinkStateRead {
  state: AccountLinkState & { match?: AccountLinkMatchResult };
  facts: LinkFacts | null;
}

function buildClaimResponse(
  family: FamilyRow,
  gate: AccountLinkGate | undefined,
): Effect.Effect<ClaimResponse, never, DbService> {
  return Effect.all([buildInvite(family), accountLinkState(family, gate)], {
    concurrency: "unbounded",
  }).pipe(
    Effect.flatMap(([{ invite, mail }, { state: linkState, facts }]) =>
      Effect.gen(function* () {
        if (
          family.kind === "host" ||
          !memberStepOn(gate?.memberStepExcludedWeddings, family.weddingId, linkState.enabled)
        ) {
          return {
            ...invite,
            rsvps: invite.rsvps.map(withoutSubmitter),
            accountLink: linkState,
          };
        }
        let state = linkState;
        let member = gate?.memberGuestId ?? null;
        if (member === null && gate?.chooseOnlyMember !== false) {
          member = singleChoosableMember(invite.members);
          if (member !== null && facts !== null) {
            state = yield* linkStateFor(facts, {
              guestId: member,
              resolveAccountId: gate?.resolveAccountId,
              avatarOrigins: gate?.avatarOrigins,
              resolveProfileDisplays: gate?.resolveProfileDisplays,
            });
          }
        }
        if (state.match) metricAccountLinkMatch(state.match);
        const { match: _match, ...accountLink } = state;
        return {
          ...invite,
          accountLink,
          member: member === null ? null : { guestId: member, ...mail.get(member) },
        };
      }),
    ),
    Effect.withSpan("cire.claim.buildResponse"),
  );
}

function choosableMembers<T extends { plusOneOf: string | null }>(members: readonly T[]): T[] {
  return members.filter((m) => m.plusOneOf === null);
}

/** The one choosable member's id, when there is exactly one; else null. */
export function singleChoosableMember(
  members: readonly { guestId: string; plusOneOf: string | null }[],
): string | null {
  const choosable = choosableMembers(members);
  return choosable.length === 1 ? (choosable[0]?.guestId ?? null) : null;
}

function buildInvite(family: FamilyRow): Effect.Effect<
  {
    invite: Omit<ClaimResponse, "accountLink">;
    mail: ReadonlyMap<string, MemberMail>;
  },
  never,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;

    const submitter = alias(guests, "submitter");
    const household = {
      familyId: sql`${family.id}`,
      weddingId: outerColumn(weddings.id),
      tier: outerColumn(weddings.tier),
    };
    const {
      wedding: [wedding],
      closingRow: [closing],
      guestRows,
      rsvpRows,
      faqEntries,
    } = yield* Effect.all(
      {
        wedding: dbQuery(() =>
          db
            .select({
              slug: weddings.slug,
              rsvpDeadline: weddings.rsvpDeadline,
              rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
              questions: guestQuestionsJson(household).as("asked_questions"),
              answers: guestAnswersJson(household).as("asked_answers"),
            })
            .from(weddings)
            .where(eq(weddings.id, family.weddingId))
            .all(),
        ),
        closingRow: dbQuery(() =>
          db
            .select({
              message: weddingInviteCustomisations.footerMessage,
              imageKey: weddingInviteCustomisations.footerImageKey,
              imageCrop: weddingInviteCustomisations.footerImageCrop,
              visible: weddingInviteCustomisations.footerVisible,
              faqVisible: weddingInviteCustomisations.faqVisible,
              updatedAt: weddingInviteCustomisations.updatedAt,
              imagesUpdatedAt: weddingInviteCustomisations.imagesUpdatedAt,
            })
            .from(weddingInviteCustomisations)
            .where(eq(weddingInviteCustomisations.weddingId, family.weddingId))
            .all(),
        ),
        guestRows: dbQuery(() =>
          db
            .select({
              guestId: guests.id,
              firstName: guests.firstName,
              lastName: guests.lastName,
              nickname: guests.nickname,
              sortOrder: guests.sortOrder,
              plusOneAllowed: guests.plusOneAllowed,
              plusOneOf: guests.plusOneOfGuestId,
              ...memberMailColumns,
              eventId: guestEvents.eventId,
            })
            .from(guests)
            .innerJoin(families, eq(families.id, guests.familyId))
            .leftJoin(guestAccountLinks, eq(guestAccountLinks.guestId, guests.id))
            .leftJoin(guestEvents, eq(guestEvents.guestId, guests.id))
            .where(eq(guests.familyId, family.id))
            .orderBy(asc(guests.sortOrder))
            .all(),
        ),
        rsvpRows: dbQuery(() =>
          db
            .select({
              guestId: rsvps.guestId,
              eventId: rsvps.eventId,
              status: rsvps.status,
              dietary: rsvps.dietary,
              dietaryPresets: rsvps.dietaryPresets,
              dietaryConsentVersion: rsvps.dietaryConsentVersion,
              hostAttestedVersion: rsvps.hostAttestedVersion,
              consentSource: rsvps.consentSource,
              submittedByGuestId: rsvps.submittedByGuestId,
              submittedByFirstName: submitter.firstName,
            })
            .from(rsvps)
            .innerJoin(guests, eq(rsvps.guestId, guests.id))
            .leftJoin(
              submitter,
              and(
                eq(submitter.id, rsvps.submittedByGuestId),
                eq(submitter.familyId, guests.familyId),
              ),
            )
            .where(eq(guests.familyId, family.id))
            .all(),
        ),
        faqEntries: inviteFaqService.listForGuests(family.weddingId),
      },
      { concurrency: "unbounded" },
    );
    const slug = wedding?.slug ?? family.weddingId;
    const questions = decodeGuestQuestions(wedding?.questions ?? null);
    const answers = decodeGuestAnswers(wedding?.answers ?? null);
    const questionsByEvent = new Map<string, EventQuestion[]>();
    for (const { eventId, ...question } of questions ?? []) {
      const ofEvent = questionsByEvent.get(eventId) ?? [];
      ofEvent.push(question);
      questionsByEvent.set(eventId, ofEvent);
    }

    const memberMap = new Map<
      string,
      {
        guestId: string;
        firstName: string;
        lastName: string;
        nickname: string | null;
        eventIds: string[];
        plusOneAllowed: boolean;
        plusOneOf: string | null;
      }
    >();
    const eventIds = new Set<string>();
    const mail = new Map<string, MemberMail>();
    for (const row of guestRows) {
      let member = memberMap.get(row.guestId);
      if (!member) {
        mail.set(row.guestId, memberMailFrom(row));
        member = {
          guestId: row.guestId,
          firstName: row.firstName,
          lastName: row.lastName,
          nickname: row.nickname,
          eventIds: [],
          plusOneAllowed: row.plusOneAllowed,
          plusOneOf: row.plusOneOf,
        };
        memberMap.set(row.guestId, member);
      }
      if (row.eventId !== null) {
        member.eventIds.push(row.eventId);
        eventIds.add(row.eventId);
      }
    }

    const eventRows =
      eventIds.size === 0
        ? []
        : yield* dbQuery(() =>
            db
              .select({ ...getTableColumns(events), runOfShow: runOfShowColumn })
              .from(events)
              .where(
                and(
                  inArray(events.id, jsonEachIn([...eventIds])),
                  eq(events.weddingId, family.weddingId),
                ),
              )
              .all(),
          );
    const plusOneEvents = new Set(
      [...memberMap.values()].filter((m) => m.plusOneAllowed).flatMap((m) => m.eventIds),
    );

    const eventList: Array<ClaimResponse["events"][number]> = [];
    for (const e of eventRows) {
      const { palette, malformed } = decodePalette(e.dressCodePalette);
      if (malformed) {
        yield* Effect.logWarning(`malformed dress_code_palette`, { eventId: e.id });
      }
      const summary: Types.Mutable<ClaimResponse["events"][number]> = {
        id: e.id,
        name: e.name,
        description: e.description,
        startAt: e.startAt,
        endAt: e.endAt,
        timezone: e.timezone,
        venueName: e.venueName ?? null,
        address: e.address ?? null,
        runOfShow: runOfShowFrom(e.runOfShow),
        gettingThere: e.gettingThere ?? null,
        childrenPolicy: e.childrenPolicy ?? null,
        plusOnePolicy:
          e.plusOnePolicy === "welcome" && !plusOneEvents.has(e.id)
            ? null
            : (e.plusOnePolicy ?? null),
        guestPolicyNote: e.guestPolicyNote ?? null,
        dressCodeDescription: e.dressCodeDescription ?? null,
        dressCodePalette: palette,
        pinterestUrl: safeHttpUrl(e.pinterestUrl),
        mapsUrl: safeHttpUrl(e.mapsUrl),
        sortOrder: e.sortOrder ?? 0,
        imageUrl: eventImageUrl(slug, e.id, e.eventImageKey),
        imageCrop: eventImageCrop(e.eventImageKey, e.eventImageCrop),
      };
      if (questions !== undefined) summary.questions = questionsByEvent.get(e.id) ?? [];
      eventList.push(summary);
    }

    const closingVisible = closing?.visible ?? true;
    const closingContent = closingVisible ? closing : undefined;
    const closingImageUrl = closingContent?.imageKey
      ? `/api/invite/${encodeURIComponent(slug)}/image/footer?v=${versionFromKey(closingContent.imageKey)}`
      : null;
    const invite = {
      familyId: family.id,
      publicId: family.publicId,
      familyName: family.familyName,
      preview: family.kind === "host",
      members: withPlusOnesAfterInviters(Array.from(memberMap.values())),
      events: eventsByStart(eventList),
      householdReplied: rsvpRows.some((r) => r.consentSource !== "organiser_attested"),
      rsvps: rsvpRows.map(
        ({
          dietaryConsentVersion,
          hostAttestedVersion,
          consentSource,
          submittedByGuestId,
          submittedByFirstName,
          ...row
        }) => ({
          ...row,
          submittedBy:
            submittedByGuestId !== null && submittedByFirstName !== null
              ? { guestId: submittedByGuestId, firstName: submittedByFirstName }
              : null,
          dietaryPresets: parsePresets(row.dietaryPresets),
          consentCurrent: isConsentCurrent({
            version: dietaryConsentVersion,
            source: consentSource,
            hostVersion: hostAttestedVersion,
            isPlusOne: (memberMap.get(row.guestId)?.plusOneOf ?? null) !== null,
          }),
        }),
      ),
      rsvpDeadline: resolveRsvpDeadline(
        wedding?.rsvpDeadline,
        wedding?.rsvpDeadlineTimezone,
        Temporal.Now.instant(),
      ),
      closing: {
        visible: closingVisible,
        message: closingContent?.message ?? null,
        imageUrl: closingImageUrl,
        imageCrop: closingContent?.imageKey ? decodeCrop(closingContent.imageCrop) : null,
      },
      faq: {
        visible: closing?.faqVisible ?? true,
        entries: faqEntries,
      },
    };
    return { invite: answers === undefined ? invite : { ...invite, answers }, mail };
  });
}

export const claimService = {
  /**
   * Resolve a claim code to its household's invite. `gate` supplies the
   * account-link state and the session's member; without one (service tests,
   * the D1 tier) the payload reports linking as off and names no member but
   * the one of a one-member household.
   */
  lookup(
    publicId: string,
    gate?: AccountLinkGate,
  ): Effect.Effect<ClaimResponse, InvalidCredentials, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [found] = yield* dbQuery(() =>
        db
          .select({ family: families, weddingDeletedAt: weddings.deletedAt })
          .from(families)
          .innerJoin(weddings, eq(weddings.id, families.weddingId))
          .where(eq(families.publicId, publicId))
          .all(),
      );
      if (!found) return yield* Effect.fail(new InvalidCredentials());
      const { family } = found;

      if (found.weddingDeletedAt !== null) return yield* Effect.fail(new InvalidCredentials());

      if (family.deactivatedAt !== null) return yield* Effect.fail(new InvalidCredentials());

      if (family.kind === "guest" && family.firstOpenedAt === null) {
        const openedAt = Temporal.Now.instant();
        yield* Effect.tryPromise(() =>
          Promise.resolve(
            db
              .update(families)
              .set({ firstOpenedAt: openedAt, updatedAt: openedAt })
              .where(
                and(
                  eq(families.id, family.id),
                  eq(families.publicId, publicId),
                  isNull(families.firstOpenedAt),
                ),
              )
              .returning({ id: families.id })
              .all(),
          ),
        ).pipe(
          Effect.tap((opened) =>
            opened.length > 0 ? Effect.sync(() => metricInviteOpened("ok")) : Effect.void,
          ),
          Effect.catch(() =>
            Effect.sync(() => metricInviteOpened("error")).pipe(
              Effect.andThen(
                Effect.logError("invite first-open write failed", { familyId: family.id }),
              ),
            ),
          ),
        );
      }

      return yield* buildClaimResponse(family, gate);
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricClaimAttempt("ok"))),
      Effect.tapError(() => Effect.sync(() => metricClaimAttempt("invalid_credentials"))),
      measureClaimLookup,
      Effect.withSpan("cire.claim.lookup"),
    );
  },

  /**
   * Re-read the invite for a household that ALREADY proved membership — the
   * `GET /api/claim/session` restore path, keyed on the `familyId` that
   * `sessionAuth` derived from the `cire_session` cookie.
   *
   * Deliberately NOT a second credential surface: no claim code is accepted
   * here, the caller cannot name a family, and the id comes only from a session
   * this API minted. It returns exactly what `lookup` returns, because it is the
   * same household looking at the same invite a second time.
   *
   * Two differences from `lookup`, both intentional:
   *  - **No first-open write.** A restore is by definition not first contact;
   *    the claim that minted this session already stamped `first_opened_at`, so
   *    writing here would only add a per-page-load write for no signal.
   *  - **Deactivation is re-checked.** Defence in depth, not a hole being
   *    closed: `familyDeactivate` already deletes the family's live sessions in
   *    the same commit as it sets `deactivated_at`, so a withdrawn invite's
   *    cookie should never validate here at all. This is the belt to that
   *    braces — if a session ever survives (a partial write, a future code path
   *    that sets the marker without the revoke), the restore still refuses.
   *    Same generic `InvalidCredentials` as `lookup`, so it is not an oracle.
   *
   * `gate` works as it does for `lookup`.
   */
  restore(
    familyId: string,
    gate?: AccountLinkGate,
  ): Effect.Effect<ClaimResponse, InvalidCredentials, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [family] = yield* dbQuery(() =>
        db.select().from(families).where(eq(families.id, familyId)).all(),
      );
      if (!family) return yield* Effect.fail(new InvalidCredentials());
      if (family.deactivatedAt !== null) return yield* Effect.fail(new InvalidCredentials());

      return yield* buildClaimResponse(family, gate);
    }).pipe(measureClaimLookup, Effect.withSpan("cire.claim.restore"));
  },

  /** All events for one wedding (organiser view), in date order. weddingId is required —
   * an unscoped variant would be a cross-tenant leak waiting to happen.
   * `weddingSlug` scopes the first-party event-image paths — distinct from
   * `events.slug`, the per-event slug. The route takes it from the member gate,
   * which has already read the wedding row. */
  listEvents(
    weddingId: string,
    weddingSlug: string,
  ): Effect.Effect<
    {
      id: string;
      name: string;
      slug: string;
      sortOrder: number;
      startAt: string;
      endAt: string;
      timezone: string;
      venueName: string | null;
      address: string | null;
      place: EventPlace | null;
      description: string;
      runOfShow: readonly RunOfShowItem[];
      gettingThere: string | null;
      childrenPolicy: ChildrenPolicy | null;
      plusOnePolicy: PlusOnePolicy | null;
      guestPolicyNote: string | null;
      dressCodeDescription: string | null;
      dressCodePalette: readonly DressSwatch[] | null;
      pinterestUrl: string | null;
      mapsUrl: string | null;
      imageUrl: string | null;
      imageCrop: ImageCrop | null;
    }[],
    never,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ ...getTableColumns(events), runOfShow: runOfShowColumn })
          .from(events)
          .where(eq(events.weddingId, weddingId))
          .all(),
      );
      return eventsByStart(rows).map((row) => {
        const { palette } = decodePalette(row.dressCodePalette);
        return {
          id: row.id,
          name: row.name,
          slug: row.slug,
          sortOrder: row.sortOrder,
          startAt: row.startAt,
          endAt: row.endAt,
          timezone: row.timezone,
          venueName: row.venueName,
          address: row.address,
          place:
            row.city !== null && row.country !== null
              ? { city: row.city, country: row.country }
              : null,
          description: row.description,
          runOfShow: runOfShowFrom(row.runOfShow),
          gettingThere: row.gettingThere,
          childrenPolicy: row.childrenPolicy,
          plusOnePolicy: row.plusOnePolicy,
          guestPolicyNote: row.guestPolicyNote,
          dressCodeDescription: row.dressCodeDescription,
          dressCodePalette: palette,
          pinterestUrl: safeHttpUrl(row.pinterestUrl),
          mapsUrl: safeHttpUrl(row.mapsUrl),
          imageUrl: eventImageUrl(weddingSlug, row.id, row.eventImageKey),
          imageCrop: eventImageCrop(row.eventImageKey, row.eventImageCrop),
        };
      });
    }).pipe(Effect.withSpan("cire.claim.listEvents"));
  },

  /** All guests for one wedding (organiser view), each with the ids of their
   * events in date order. weddingId is required — an unscoped variant would be
   * a cross-tenant leak waiting to happen. */
  getAllGuests(weddingId: string): Effect.Effect<OrganiserGuestRow[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [schedule, rows] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({ id: events.id })
              .from(events)
              .where(eq(events.weddingId, weddingId))
              .orderBy(...startOrder)
              .all(),
          ),
          dbQuery(() =>
            db
              .select({
                guestId: guests.id,
                familyId: families.id,
                firstName: guests.firstName,
                lastName: guests.lastName,
                nickname: guests.nickname,
                plusOneAllowed: guests.plusOneAllowed,
                plusOneOf: guests.plusOneOfGuestId,
                publicId: families.publicId,
                familyName: families.familyName,
                codeSharedAt: families.codeSharedAt,
                firstOpenedAt: families.firstOpenedAt,
                deactivatedAt: families.deactivatedAt,
                email: guests.email,
                emailSource: guests.emailSource,
                mailStops: sql<number>`${storedAddressStops}`.mapWith(Number),
                unsubscribedAway:
                  sql<number>`(${unsubscribedSeat(sql`0`)} or (${guests.emailHash} is null and ${accountStoppedSeat}))`.mapWith(
                    Number,
                  ),
                events: sql<string>`(select json_group_array(${guestEvents.eventId}) from ${guestEvents} where ${guestEvents.guestId} = ${guests.id})`,
              })
              .from(guests)
              .innerJoin(families, eq(guests.familyId, families.id))
              .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
              .orderBy(asc(guests.sortOrder))
              .all(),
          ),
        ],
        { concurrency: 2 },
      );
      const places = new Map(schedule.map(({ id }, place) => [id, place]));
      const placeOf = (eventId: string) => places.get(eventId) ?? places.size;
      const inDateOrder = (eventIds: string[]) =>
        eventIds.toSorted((a, b) => placeOf(a) - placeOf(b));

      return rows.map((row) => ({
        guestId: row.guestId,
        familyId: row.familyId,
        publicId: row.publicId,
        familyName: row.familyName,
        firstName: row.firstName,
        lastName: row.lastName,
        nickname: row.nickname,
        events: inDateOrder(JSON.parse(row.events) as string[]),
        plusOneAllowed: row.plusOneAllowed,
        plusOneOf: row.plusOneOf,
        codeSharedAt: row.codeSharedAt === null ? null : row.codeSharedAt.epochMilliseconds,
        firstOpenedAt: row.firstOpenedAt === null ? null : row.firstOpenedAt.epochMilliseconds,
        deactivatedAt: row.deactivatedAt === null ? null : row.deactivatedAt.epochMilliseconds,
        email: row.email,
        emailSource: row.email === null ? null : row.emailSource,
        emailOptedOut: (row.mailStops & ADDRESS_STOP.optedOut) !== 0,
        emailUnsubscribed:
          row.unsubscribedAway === 1 || (row.mailStops & ADDRESS_STOP.unsubscribedShown) !== 0,
      }));
    }).pipe(Effect.withSpan("cire.claim.getAllGuests"));
  },

  /**
   * All HOUSEHOLDS for one wedding (organiser view), including ones that hold no
   * guests — see {@link OrganiserHouseholdRow} for why the guest-shaped read
   * can't answer this. Ordered oldest-first so the editor appends a code-only
   * household in creation order rather than an arbitrary one.
   */
  getAllHouseholds(weddingId: string): Effect.Effect<OrganiserHouseholdRow[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const rows = yield* dbQuery(() =>
        db
          .select({
            familyId: families.id,
            publicId: families.publicId,
            familyName: families.familyName,
            codeSharedAt: families.codeSharedAt,
            firstOpenedAt: families.firstOpenedAt,
            deactivatedAt: families.deactivatedAt,
            guestCount: count(guests.id),
          })
          .from(families)
          .leftJoin(guests, eq(guests.familyId, families.id))
          .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
          .groupBy(families.id)
          .orderBy(asc(families.createdAt))
          .all(),
      );

      return rows.map((row) => ({
        familyId: row.familyId,
        publicId: row.publicId,
        familyName: row.familyName,
        guestCount: row.guestCount,
        codeSharedAt: row.codeSharedAt === null ? null : row.codeSharedAt.epochMilliseconds,
        firstOpenedAt: row.firstOpenedAt === null ? null : row.firstOpenedAt.epochMilliseconds,
        deactivatedAt: row.deactivatedAt === null ? null : row.deactivatedAt.epochMilliseconds,
      }));
    }).pipe(Effect.withSpan("cire.claim.getAllHouseholds"));
  },
};
