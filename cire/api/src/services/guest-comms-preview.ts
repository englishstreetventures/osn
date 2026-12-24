import { families, guestCommsLog, guests, weddings } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { ADDRESS_STOP } from "./email-suppression";
import {
  type GuestCommsKind,
  type PlacedSeat,
  type PlannedSkipReason,
  readSeats,
  REPEAT_WINDOW_S,
  sendReached,
} from "./guest-comms-plan";

/** Why a host is told that an address gets no email. */
export type PreviewSkipReason = Exclude<PlannedSkipReason, "host_preview">;

/**
 * What a send would do for one household. `reached`: at least one of its seats
 * has an address, or a linked account, that the hosts know of no stop of.
 * `no_address`: none of its guests has an address, or it has no guests, so its
 * message has to be copied by hand. `skipped`: every address it has is left out
 * for a reason the counts give. `withdrawn`: the hosts turned its invitation off.
 */
export type PreviewState = "reached" | "no_address" | "skipped" | "withdrawn";

/** One household of a preview. */
export interface PreviewedHousehold {
  readonly familyId: string;
  readonly state: PreviewState;
  /**
   * The household was sent an `invite_live` email and its code was replaced
   * since, so the code in that email no longer opens the invitation. It says that
   * a host sent it, never that it arrived. False says nothing: a household put
   * back after a delete has no record of what it was sent.
   */
  readonly codeReplaced: boolean;
}

/** What a send to some households would do, as far as a host may know. */
export interface PreviewCounts {
  /** Seats' own addresses that would get the email. */
  readonly toSend: number;
  /** Seats linked to a musubi account, whatever holds that account's address. */
  readonly linkedAccount: number;
  /** Seats with no address and no link, a withdrawn household's aside. */
  readonly noAddress: number;
  /**
   * Seats that would not get the email, by why. `unconfirmed`: the guest list
   * shows the address as unsubscribed. `repeat`: a host sent the household the
   * same kind of email in the last 10 minutes, counted from the last time one did.
   */
  readonly skipped: Readonly<Record<PreviewSkipReason, number>>;
  /** Every guest household asked for, by id. */
  readonly households: readonly PreviewedHousehold[];
}

interface Asked {
  readonly weddingId: string;
  readonly kind: GuestCommsKind;
  readonly households: readonly string[] | "all";
}

interface HouseholdRow {
  readonly familyId: string;
  readonly withdrawn: number;
  readonly codeChangedAtS: number | null;
  readonly sentAtS: number | null;
}

const householdsQuery = (db: Db, { weddingId, kind, households }: Asked) => {
  const scope: SQL[] = [
    eq(families.weddingId, weddingId),
    eq(families.kind, "guest"),
    weddingIsLive,
  ];
  if (households !== "all") scope.push(inArray(families.id, jsonEachIn([...households])));
  return db
    .select({
      familyId: families.id,
      withdrawn: sql<number>`${families.deactivatedAt} is not null`.mapWith(Number),
      codeChangedAtS: sql<number | null>`${families.codeChangedAt}`,
      sentAtS: sql<
        number | null
      >`(select max(${guestCommsLog.createdAt}) from ${guests} inner join ${guestCommsLog} on ${guestCommsLog.guestId} = ${guests.id} where ${guests.familyId} = ${families.id} and ${guestCommsLog.kind} = ${kind} and ${sendReached})`,
    })
    .from(families)
    .innerJoin(weddings, eq(families.weddingId, weddings.id))
    .where(and(...scope))
    .orderBy(asc(families.id));
};

type SeatIs = "linked" | "own" | "no_address" | Exclude<PreviewSkipReason, "withdrawn">;

const isOpen = ({ row, stop }: PlacedSeat): boolean =>
  stop === "none" || (stop !== "opted_out" && (row.stops & ADDRESS_STOP.unsubscribedShown) === 0);

const judge = (seats: readonly PlacedSeat[]): SeatIs[] => {
  const own = seats.filter((s) => s.row.linked === 0 && s.to !== null);
  const open = new Set(own.filter(isOpen).map((s) => s.to!.hash));
  const counted = new Set<string>();
  return seats.map((seat) => {
    if (seat.row.linked === 1) return "linked";
    if (seat.to === null) return "no_address";
    if (seat.stop === "opted_out") return "suppressed";
    const { hash } = seat.to;
    if (!isOpen(seat) && open.has(hash)) return "unconfirmed";
    if (counted.has(hash)) return "same_address";
    counted.add(hash);
    return isOpen(seat) ? "own" : "unconfirmed";
  });
};

const stateOf = (seats: readonly SeatIs[]): PreviewState => {
  if (seats.some((is) => is === "own" || is === "linked")) return "reached";
  return seats.every((is) => is === "no_address") ? "no_address" : "skipped";
};

/**
 * What a send of `kind` to `households` at `now` would do, as far as a host may
 * know (wiki/cire/cire-guest-comms.md §What a host sees). Any answer may be about
 * one household alone, asked for as often as a host likes, so every one of them
 * turns only on what the guest list shows, on which seats are linked, and on what
 * the hosts did themselves: sent, and replaced a code. So it is no copy of
 * `planGuestMail`, which also knows what a host is not told: an address that only
 * the stop of a linked account's own address holds counts here as any other, and
 * so does one whose emails for the day are spent.
 */
export function previewCounts(
  { weddingId, kind, households }: Asked,
  now: Temporal.Instant,
): Effect.Effect<PreviewCounts, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const asked = { weddingId, kind, households };
    const [{ seats }, rows] = yield* Effect.all(
      [readSeats(asked, now, false), dbQuery(() => householdsQuery(db, asked).all())],
      { concurrency: "unbounded" },
    );
    const seatsOf = Map.groupBy(seats, (s) => s.row.familyId);
    const counts = { own: 0, linked: 0, no_address: 0 };
    const skipped = { suppressed: 0, withdrawn: 0, unconfirmed: 0, same_address: 0, repeat: 0 };
    const said = (rows as readonly HouseholdRow[]).map((row): PreviewedHousehold => {
      const { familyId, codeChangedAtS, sentAtS } = row;
      const codeReplaced =
        kind === "invite_live" &&
        sentAtS !== null &&
        codeChangedAtS !== null &&
        sentAtS <= codeChangedAtS;
      const justSent =
        !codeReplaced && sentAtS !== null && sentAtS > toEpochSeconds(now) - REPEAT_WINDOW_S;
      const seen = judge(seatsOf.get(familyId) ?? []);
      if (row.withdrawn === 1) {
        skipped.withdrawn += seen.filter((is) => is !== "no_address").length;
        return { familyId, state: "withdrawn", codeReplaced };
      }
      const judged = seen.map((is) =>
        justSent && (is === "own" || is === "linked") ? ("repeat" as const) : is,
      );
      for (const is of judged) {
        if (is === "own" || is === "linked" || is === "no_address") counts[is] += 1;
        else skipped[is] += 1;
      }
      return { familyId, state: stateOf(judged), codeReplaced };
    });
    return {
      toSend: counts.own,
      linkedAccount: counts.linked,
      noAddress: counts.no_address,
      skipped,
      households: said,
    };
  });
}
