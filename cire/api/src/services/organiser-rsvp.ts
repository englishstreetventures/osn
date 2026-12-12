import { events, families, guestEvents, guests } from "@cire/db";
import {
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  type DietaryPreset,
} from "@cire/dietary";
import { and, eq, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import type { ConsentSource } from "./rsvp";
import { PlusOneChanged, rsvpService } from "./rsvp";

class GuestNotInWedding extends Data.TaggedError("GuestNotInWedding") {}

class EventNotInWedding extends Data.TaggedError("EventNotInWedding") {}

class GuestNotInvitedToEvent extends Data.TaggedError("GuestNotInvitedToEvent") {}

class PlusOneDietaryUnavailable extends Data.TaggedError("PlusOneDietaryUnavailable") {}

class DietaryAttestationMismatch extends Data.TaggedError("DietaryAttestationMismatch") {}

interface OrganiserRsvpInput {
  weddingId: string;
  /** The OSN profile id of the organiser making this write, from the route's
   *  auth context. Stored as the row's latest writer and, on a dietary answer,
   *  as its attester. */
  actorOsnProfileId: string;
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  /** The dietary answer as recorded by the organiser from a phone or paper
   *  reply: free text and picks from the closed vocabulary. `null` when the
   *  organiser recorded a status only, which keeps the stored answer. */
  dietary: { text: string; presets: readonly DietaryPreset[] } | null;
  /** Whether the organiser attests the guest consented to storing their dietary
   *  requirements. Only meaningful when there IS dietary data — presets or free
   *  text, both special-category (the route collapses those); stamps the
   *  Art. 9(2)(a) consent record as organiser-attested. */
  dietaryConsent: boolean;
  /** The version of the attestation wording the portal showed. Checked only
   *  when there is dietary data; the route has already refused any version
   *  that is neither organiser attestation's. */
  dietaryAttestation: string;
  /** The full name the portal showed a plus-one's box for. Checked only on a
   *  plus-one's dietary data, inside the write. */
  dietaryAttestedName: string;
}

export interface OrganiserRsvpResult {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
  consentSource: ConsentSource;
}

export const organiserRsvpService = {
  record(
    input: OrganiserRsvpInput,
  ): Effect.Effect<
    OrganiserRsvpResult,
    | GuestNotInWedding
    | EventNotInWedding
    | GuestNotInvitedToEvent
    | PlusOneDietaryUnavailable
    | PlusOneChanged
    | DietaryAttestationMismatch,
    DbService
  > {
    const { weddingId, guestId, eventId, status, actorOsnProfileId } = input;
    const dietary = input.dietary?.text ?? "";
    const dietaryPresets = input.dietary?.presets ?? [];
    const consentSource: ConsentSource = "organiser_attested";
    const hasDietaryData = dietary.length > 0 || dietaryPresets.length > 0;
    const dietaryConsent = hasDietaryData && input.dietaryConsent;

    return Effect.gen(function* () {
      const db = yield* DbService;

      const [guestRow] = yield* dbQuery(() =>
        db
          .select({
            familyId: guests.familyId,
            plusOneOf: guests.plusOneOfGuestId,
            eventInWedding:
              sql<number>`EXISTS (SELECT 1 FROM ${events} WHERE ${events.id} = ${eventId} AND ${events.weddingId} = ${weddingId})`.mapWith(
                Number,
              ),
            invited:
              sql<number>`EXISTS (SELECT 1 FROM ${guestEvents} WHERE ${guestEvents.guestId} = ${guestId} AND ${guestEvents.eventId} = ${eventId})`.mapWith(
                Number,
              ),
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .where(
            and(
              eq(guests.id, guestId),
              eq(families.weddingId, weddingId),
              eq(families.kind, "guest"),
            ),
          )
          .all(),
      );
      if (!guestRow) return yield* Effect.fail(new GuestNotInWedding());
      if (!guestRow.eventInWedding) return yield* Effect.fail(new EventNotInWedding());
      if (!guestRow.invited) return yield* Effect.fail(new GuestNotInvitedToEvent());

      const isPlusOne = guestRow.plusOneOf !== null;
      if (
        hasDietaryData &&
        isPlusOne &&
        input.dietaryAttestation !== ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version
      ) {
        return yield* Effect.fail(new PlusOneDietaryUnavailable());
      }
      if (
        hasDietaryData &&
        !isPlusOne &&
        input.dietaryAttestation !== ORGANISER_DIETARY_ATTESTATION.version
      ) {
        return yield* Effect.fail(new DietaryAttestationMismatch());
      }

      if (input.dietary === null) {
        const stored = yield* rsvpService.recordStatus({
          weddingId,
          familyId: guestRow.familyId,
          guestId,
          eventId,
          status,
          recordedByOsnProfileId: actorOsnProfileId,
        });
        return { guestId, eventId, ...stored };
      }

      const reply = {
        guestId,
        eventId,
        status,
        dietary,
        dietaryPresets,
        dietaryConsent,
        consentSource,
        plusOne: isPlusOne,
        recordedByOsnProfileId: actorOsnProfileId,
      };
      if (hasDietaryData && isPlusOne) {
        const written = yield* rsvpService.submitRsvpIfNamed(reply, input.dietaryAttestedName);
        if (!written) return yield* Effect.fail(new PlusOneChanged());
      } else {
        yield* rsvpService.submitRsvp(reply);
      }

      return { guestId, eventId, status, dietary, dietaryPresets, consentSource };
    }).pipe(Effect.withSpan("cire.organiser-rsvp.record"));
  },
};
