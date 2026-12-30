import {
  hostRsvpNotices,
  rsvpChanges,
  weddingHosts,
  weddings,
  type RsvpChangeKind,
} from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { EmailService, type SendEmailInput } from "@shared/email";
import type { RsvpDigestChangeKind } from "@shared/email/templates";
import { Temporal } from "@shared/temporal";
import { and, eq, getTableColumns, gt, gte, inArray, max, sql, type SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService } from "../db";
import type { Db } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { deriveDigestStopKey, digestStopUrl, type DigestStopTarget } from "../lib/digest-stop";
import { metricRsvpDigestEmails, type RsvpDigestOutcome } from "../metrics";
import { decideCapability, type WeddingRole } from "../middleware/wedding-role";
import { normaliseHostRole } from "./hosts";
import type { OrganiserEmailAnswer, OsnOrganiserEmailLookup } from "./osn-bridge";
import { type PurgeStopOptions, restoreStopState } from "./purge-stop";
import { householdChanges, laterNoticeTime, stopDigestStatement } from "./rsvp-changes";

/**
 * Recipients per run. One osn-api lookup call takes 100 ids and one Resend
 * batch call takes 100 emails, so a full run costs two external subrequests
 * of the invocation's shared 50.
 */
export const RSVP_DIGEST_MAX_EMAILS_PER_RUN = 100;

/** How far back a digest reaches. Bounds the reads, and the size of a first digest. */
export const RSVP_DIGEST_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

class RsvpDigestError extends Data.TaggedError("RsvpDigestError")<{
  reason: string;
}> {}

export interface RsvpDigestResult {
  sent: number;
  failed: number;
  noAddress: number;
  lookupFailed: number;
  deferred: number;
}

interface RsvpDigestOptions {
  /** Base of the portal link — the organiser origin from `WEB_ORIGIN`. */
  organiserOrigin: string;
  lookup: OsnOrganiserEmailLookup;
  /**
   * The deletion-record bucket, whose `sweep/stop` holds the whole run while a
   * restore of the database waits for its replay (`services/purge-stop.ts`),
   * and whether the tier is deployed, where no bucket bound holds it too.
   */
  restoreStop: Pick<PurgeStopOptions, "bucket" | "deployed">;
  now?: Temporal.Instant;
  maxEmails?: number;
  /**
   * Where each email's one-click stop link points, and the secret its key is
   * derived from (`lib/digest-stop.ts`) — derived only once a run has someone
   * to mail. Absent ⇒ the emails carry no stop link and no `List-Unsubscribe`
   * header; the Overview switch is then the only way out.
   */
  stopLinks?: { apiOrigin: string; secret: string };
}

/** What a stop link did. `no_seat` — the person no longer holds a seat that
 *  receives the digest, so there was nothing to turn off. `stale` — the digest
 *  was turned on again, or the seat given again, since the link was sent, so it
 *  stops nothing. */
type DigestStopOutcome = "stopped" | "no_seat" | "stale";

/** What a stop link finds: a digest it stops, `on` or already `off`, or why it stops none. */
type DigestLinkState = "on" | "off" | "no_seat" | "stale";

interface Recipient {
  weddingId: string;
  osnProfileId: string;
  seatId: string;
  /** Their `digest_generation`, signed into their stop link. */
  generation: number;
  /** Their `digest_seq`: changes at or below it were mailed already. */
  cursor: number;
  /** Changes before this are not theirs: the look-back, or when their seat began. */
  since: number;
}

interface Mark {
  weddingId: string;
  osnProfileId: string;
  seq: number;
}

interface ChangeGroup {
  weddingId: string;
  familyId: string;
  kind: RsvpChangeKind;
  maxSeq: number;
  maxAt: number;
}

const EMPTY: RsvpDigestResult = { sent: 0, failed: 0, noAddress: 0, lookupFailed: 0, deferred: 0 };

const noticeKey = (weddingId: string, osnProfileId: string) => `${weddingId}::${osnProfileId}`;

const read = <A>(run: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(run()),
    catch: (e) => new RsvpDigestError({ reason: String(e) }),
  });

const epochMs = (at: Temporal.Instant | null): number => at?.epochMilliseconds ?? 0;

const receivesDigest = (role: WeddingRole) => decideCapability(role, "editor").allowed;

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Pick up to `limit` recipients, one wedding at a time round the weddings.
 * Weddings go in order of their longest-waiting recipient, and each wedding's
 * recipients oldest cursor first, so what is left over goes first next run.
 */
interface RecipientChoice {
  chosen: Recipient[];
  /** Pending recipients left for a later run. */
  deferred: number;
}

export function chooseRecipients(pending: readonly Recipient[], limit: number): RecipientChoice {
  const byWedding = new Map<string, Recipient[]>();
  for (const recipient of pending) {
    const list = byWedding.get(recipient.weddingId) ?? [];
    list.push(recipient);
    byWedding.set(recipient.weddingId, list);
  }
  const queues = [...byWedding.values()].map((list) =>
    list.toSorted((a, b) => a.cursor - b.cursor || byString(a.osnProfileId, b.osnProfileId)),
  );
  queues.sort((a, b) => a[0]!.cursor - b[0]!.cursor || byString(a[0]!.weddingId, b[0]!.weddingId));

  const chosen: Recipient[] = [];
  for (let round = 0; chosen.length < limit; round++) {
    let took = false;
    for (const queue of queues) {
      if (chosen.length >= limit) break;
      const next = queue[round];
      if (!next) continue;
      chosen.push(next);
      took = true;
    }
    if (!took) break;
  }
  return { chosen, deferred: pending.length - chosen.length };
}

function countGroups(groups: readonly ChangeGroup[]) {
  const byKind = new Map<RsvpChangeKind, Set<string>>();
  const households = new Set<string>();
  for (const group of groups) {
    households.add(group.familyId);
    const set = byKind.get(group.kind) ?? new Set<string>();
    set.add(group.familyId);
    byKind.set(group.kind, set);
  }
  const counts: Partial<Record<RsvpDigestChangeKind, number>> = {};
  for (const [kind, families] of byKind) counts[kind] = families.size;
  return { households: households.size, counts };
}

function buildMarkStatement(db: Db, marks: readonly Mark[], now: Temporal.Instant) {
  const updatedAt = hostRsvpNotices.updatedAt.mapToDriverValue(now);
  const payload = JSON.stringify(marks.map((m) => [m.weddingId, m.osnProfileId, m.seq]));
  const wedding = sql`json_extract(value, '$[0]')`;
  const profile = sql`json_extract(value, '$[1]')`;
  const columns = {
    weddingId: wedding,
    osnProfileId: profile,
    seenSeq: sql`0`,
    digestSeq: sql`json_extract(value, '$[2]')`,
    digestEnabled: sql`1`,
    updatedAt: sql`${updatedAt}`,
    digestGeneration: sql`0`,
  } satisfies Record<keyof typeof hostRsvpNotices.$inferSelect, SQL>;
  const selectList = Object.keys(getTableColumns(hostRsvpNotices)).map((key) => {
    if (!Object.hasOwn(columns, key)) {
      throw new Error(`host_rsvp_notices column "${key}" has no value`);
    }
    return columns[key as keyof typeof columns];
  });
  const stillOrganiser = sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${wedding} AND ${weddingHosts.osnProfileId} = ${profile})`;
  return db
    .insert(hostRsvpNotices)
    .select(
      sql`SELECT ${sql.join(selectList, sql`, `)} FROM json_each(${payload}) WHERE ${stillOrganiser}`,
    )
    .onConflictDoUpdate({
      target: [hostRsvpNotices.weddingId, hostRsvpNotices.osnProfileId],
      set: {
        digestSeq: sql`max(${hostRsvpNotices.digestSeq}, excluded.digest_seq)`,
        updatedAt: laterNoticeTime,
      },
    });
}

/**
 * The digest's first read: each wedding with a household change in the
 * window, its newest seq and newest time. An organiser's status save is no
 * change to mail, so a wedding with only those is no candidate and its
 * markers stay. The `+` keeps SQLite from answering the `GROUP BY` by walking
 * a wedding index over the whole 90-day log; with it the read ranges over
 * `rsvp_changes_household_created_at_idx` (pinned by a plan test), the
 * household's rows of the window and no organiser's.
 */
export function buildCandidateQuery(db: Db, since: Temporal.Instant) {
  return db
    .select({
      weddingId: rsvpChanges.weddingId,
      maxSeq: max(rsvpChanges.seq),
      maxAt: max(rsvpChanges.createdAt),
    })
    .from(rsvpChanges)
    .where(and(gte(rsvpChanges.createdAt, since), householdChanges))
    .groupBy(sql`+${rsvpChanges.weddingId}`);
}

function sendAll(
  emailService: EmailService["Service"],
  messages: readonly { key: string; input: SendEmailInput }[],
): Effect.Effect<Set<string>> {
  if (messages.length === 0) return Effect.succeed(new Set());
  const failedWarning = Effect.logWarning("rsvp digest: send failed — retried next run");
  if (emailService.sendBatch) {
    return emailService.sendBatch(messages.map((m) => m.input)).pipe(
      Effect.as(new Set(messages.map((m) => m.key))),
      Effect.catchCause(() =>
        failedWarning.pipe(
          Effect.annotateLogs({ template: "rsvp-change-digest", batch: messages.length }),
          Effect.as(new Set<string>()),
        ),
      ),
    );
  }
  return Effect.forEach(
    messages,
    (message) =>
      emailService.send(message.input).pipe(
        Effect.as([message.key]),
        Effect.catchCause(() =>
          failedWarning.pipe(
            Effect.annotateLogs({ template: "rsvp-change-digest" }),
            Effect.as([] as string[]),
          ),
        ),
      ),
    { concurrency: 4 },
  ).pipe(Effect.map((keys) => new Set(keys.flat())));
}

export const rsvpDigestService = {
  /**
   * The daily run. It sends nothing and moves no marker while the restore's
   * stop stands or cannot be read (`restoreStop`): until the replay has run, a
   * restored row can have a digest on that its host turned off. The next run
   * covers the days between, back to the lookback.
   */
  sendDailyDigests(
    options: RsvpDigestOptions,
  ): Effect.Effect<RsvpDigestResult, RsvpDigestError, DbService | EmailService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const emailService = yield* EmailService;
      const now = options.now ?? Temporal.Now.instant();
      const stop = yield* restoreStopState({
        ...options.restoreStop,
        nowMs: now.epochMilliseconds,
      });
      if (stop.stopped) {
        yield* stop.ageDays === null
          ? Effect.logError("rsvp digest paused by the restore stop")
          : Effect.logWarning("rsvp digest paused by the restore stop", { age_days: stop.ageDays });
        return EMPTY;
      }
      const maxEmails = options.maxEmails ?? RSVP_DIGEST_MAX_EMAILS_PER_RUN;
      const lookback = now.subtract({ milliseconds: RSVP_DIGEST_LOOKBACK_MS });

      const candidates = yield* read(() => buildCandidateQuery(db, lookback).all());
      if (candidates.length === 0) return EMPTY;
      const newest = new Map(
        candidates.map((c) => [c.weddingId, { seq: c.maxSeq ?? 0, at: epochMs(c.maxAt) }]),
      );
      const weddingIds = [...newest.keys()];

      const [weddingRows, hostRows, noticeRows] = yield* Effect.all(
        [
          read(() =>
            db
              .select({
                id: weddings.id,
                name: weddings.displayName,
              })
              .from(weddings)
              .where(and(inArray(weddings.id, jsonEachIn(weddingIds)), weddingIsLive))
              .all(),
          ),
          read(() =>
            db
              .select({
                id: weddingHosts.id,
                weddingId: weddingHosts.weddingId,
                osnProfileId: weddingHosts.osnProfileId,
                role: weddingHosts.role,
                createdAt: weddingHosts.createdAt,
              })
              .from(weddingHosts)
              .where(inArray(weddingHosts.weddingId, jsonEachIn(weddingIds)))
              .all(),
          ),
          read(() =>
            db
              .select({
                weddingId: hostRsvpNotices.weddingId,
                osnProfileId: hostRsvpNotices.osnProfileId,
                digestEnabled: hostRsvpNotices.digestEnabled,
                digestSeq: hostRsvpNotices.digestSeq,
                digestGeneration: hostRsvpNotices.digestGeneration,
              })
              .from(hostRsvpNotices)
              .where(inArray(hostRsvpNotices.weddingId, jsonEachIn(weddingIds)))
              .all(),
          ),
        ],
        { concurrency: "unbounded" },
      );

      const notices = new Map(noticeRows.map((n) => [noticeKey(n.weddingId, n.osnProfileId), n]));
      const names = new Map(weddingRows.map((w) => [w.id, w.name]));
      const people = hostRows.map((h) => ({
        seatId: h.id,
        weddingId: h.weddingId,
        osnProfileId: h.osnProfileId,
        role: normaliseHostRole(h.role),
        seatedAt: h.createdAt.epochMilliseconds,
      }));
      const pending: Recipient[] = [];
      for (const person of people) {
        if (!names.has(person.weddingId)) continue;
        if (!receivesDigest(person.role)) continue;
        const notice = notices.get(noticeKey(person.weddingId, person.osnProfileId));
        if (notice?.digestEnabled === false) continue;
        const cursor = notice?.digestSeq ?? 0;
        const since = notice
          ? lookback.epochMilliseconds
          : Math.max(lookback.epochMilliseconds, person.seatedAt);
        const latest = newest.get(person.weddingId);
        if (!latest || cursor >= latest.seq || latest.at < since) continue;
        pending.push({
          weddingId: person.weddingId,
          osnProfileId: person.osnProfileId,
          seatId: person.seatId,
          generation: notice?.digestGeneration ?? 0,
          cursor,
          since,
        });
      }
      const { chosen, deferred } = chooseRecipients(pending, maxEmails);
      if (chosen.length === 0) return EMPTY;

      const chosenWeddings = [...new Set(chosen.map((r) => r.weddingId))];
      const minCursor = Math.min(...chosen.map((r) => r.cursor));
      const groups: ChangeGroup[] = (yield* read(() =>
        db
          .select({
            weddingId: rsvpChanges.weddingId,
            familyId: rsvpChanges.familyId,
            kind: sql<RsvpChangeKind>`${rsvpChanges.kind}`,
            maxSeq: max(rsvpChanges.seq),
            maxAt: max(rsvpChanges.createdAt),
          })
          .from(rsvpChanges)
          .where(
            and(
              inArray(rsvpChanges.weddingId, jsonEachIn(chosenWeddings)),
              gte(rsvpChanges.createdAt, lookback),
              gt(rsvpChanges.seq, minCursor),
              householdChanges,
            ),
          )
          .groupBy(rsvpChanges.weddingId, rsvpChanges.familyId, rsvpChanges.kind)
          .all(),
      )).map((g) => ({
        weddingId: g.weddingId,
        familyId: g.familyId,
        kind: g.kind,
        maxSeq: g.maxSeq ?? 0,
        maxAt: epochMs(g.maxAt),
      }));

      const answer: OrganiserEmailAnswer = yield* Effect.tryPromise(() =>
        options.lookup([...new Set(chosen.map((r) => r.osnProfileId))]),
      ).pipe(Effect.orElseSucceed(() => ({ answered: false, emails: new Map<string, string>() })));
      if (!answer.answered) {
        const result = { ...EMPTY, lookupFailed: chosen.length, deferred };
        yield* Effect.sync(() => record(result));
        yield* Effect.logWarning("rsvp digest: osn-api did not answer — nothing sent", {
          recipients: chosen.length,
        });
        return result;
      }

      const stopUrls = yield* signStopLinks(
        options.stopLinks,
        chosen.filter((r) => answer.emails.has(r.osnProfileId)),
      );
      const origin = options.organiserOrigin.replace(/\/+$/, "");
      const plans = chosen.map((recipient) => {
        const mine = groups.filter(
          (g) =>
            g.weddingId === recipient.weddingId &&
            g.maxSeq > recipient.cursor &&
            g.maxAt >= recipient.since,
        );
        const mark: Mark = {
          weddingId: recipient.weddingId,
          osnProfileId: recipient.osnProfileId,
          seq:
            mine.length > 0
              ? Math.max(...mine.map((g) => g.maxSeq))
              : (newest.get(recipient.weddingId)?.seq ?? 0),
        };
        const key = noticeKey(recipient.weddingId, recipient.osnProfileId);
        const to = answer.emails.get(recipient.osnProfileId);
        if (mine.length === 0) return { key, mark, outcome: null, input: null };
        if (!to) return { key, mark, outcome: "no_address" as const, input: null };
        const { households, counts } = countGroups(mine);
        const input: SendEmailInput = {
          template: "rsvp-change-digest",
          to,
          data: {
            weddingName: names.get(recipient.weddingId) ?? "",
            households,
            counts,
            rsvpUrl: `${origin}/#/w/${encodeURIComponent(recipient.weddingId)}/guests/rsvps`,
            stopUrl: stopUrls.get(key),
          },
        };
        return { key, mark, outcome: null, input };
      });

      const messages = plans.flatMap((p) => (p.input ? [{ key: p.key, input: p.input }] : []));
      const sentKeys = yield* sendAll(emailService, messages);

      const marks = plans.flatMap((p) => (p.input && !sentKeys.has(p.key) ? [] : [p.mark]));
      if (marks.length > 0) yield* read(() => buildMarkStatement(db, marks, now).run());

      const result: RsvpDigestResult = {
        sent: sentKeys.size,
        failed: messages.length - sentKeys.size,
        noAddress: plans.filter((p) => p.outcome === "no_address").length,
        lookupFailed: 0,
        deferred,
      };
      yield* Effect.sync(() => record(result));
      yield* Effect.logInfo("rsvp digest run complete", { ...result });
      return result;
    }).pipe(Effect.withSpan("cire.rsvp_digest.send"));
  },

  /**
   * What a verified stop link finds now. A link stands while the person holds
   * the seat it was sent to and its generation is the digest's; a missing
   * notice row is a digest that is on, at generation 0. Reads one row.
   */
  linkState(target: DigestStopTarget): Effect.Effect<DigestLinkState, RsvpDigestError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* read(() =>
        db
          .select({
            seatId: weddingHosts.id,
            seatRole: weddingHosts.role,
            enabled: hostRsvpNotices.digestEnabled,
            generation: hostRsvpNotices.digestGeneration,
          })
          .from(weddingHosts)
          .leftJoin(
            hostRsvpNotices,
            and(
              eq(hostRsvpNotices.weddingId, weddingHosts.weddingId),
              eq(hostRsvpNotices.osnProfileId, weddingHosts.osnProfileId),
            ),
          )
          .where(
            and(
              eq(weddingHosts.weddingId, target.weddingId),
              eq(weddingHosts.osnProfileId, target.osnProfileId),
            ),
          )
          .all(),
      );
      if (!row || !receivesDigest(normaliseHostRole(row.seatRole))) return "no_seat";
      if (target.seatId !== null && target.seatId !== row.seatId) return "stale";
      if (target.generation !== (row.generation ?? 0)) return "stale";
      return row.enabled === false ? "off" : "on";
    }).pipe(Effect.withSpan("cire.rsvp_digest.link_state"));
  },

  /**
   * Turn one person's digest off for one wedding, from a verified stop link.
   * Acts only while they hold a seat that receives the digest — the same
   * `editor` capability the run mails — so a link from before a seat was
   * removed leaves no row behind for someone who is no longer a host. The
   * link's seat and generation are checked again in the statement that writes,
   * so a stop that meets a switch-on leaves the digest just turned on alone;
   * when that statement changes nothing, a second read says why.
   * `changed` says whether the digest was on, for the caller to record the stop.
   */
  stop(
    target: DigestStopTarget,
  ): Effect.Effect<
    { readonly outcome: DigestStopOutcome; readonly changed: boolean },
    RsvpDigestError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const found = yield* rsvpDigestService.linkState(target);
      if (found === "off") return { outcome: "stopped" as const, changed: false };
      if (found !== "on") return { outcome: found, changed: false };
      const result = yield* read(() =>
        stopDigestStatement(db, target, Temporal.Now.instant(), { link: target }).run(),
      );
      if (rowsChanged(result) > 0) return { outcome: "stopped" as const, changed: true };
      const left = yield* rsvpDigestService.linkState(target);
      if (left === "on") {
        return yield* Effect.fail(new RsvpDigestError({ reason: "digest still on after a stop" }));
      }
      return { outcome: left === "off" ? ("stopped" as const) : left, changed: false };
    }).pipe(Effect.withSpan("cire.rsvp_digest.stop"));
  },
};

function signStopLinks(
  stopLinks: RsvpDigestOptions["stopLinks"],
  recipients: readonly Recipient[],
): Effect.Effect<Map<string, string>> {
  if (!stopLinks || recipients.length === 0) return Effect.succeed(new Map());
  return Effect.tryPromise(async () => {
    const key = await deriveDigestStopKey(stopLinks.secret);
    return Promise.all(
      recipients.map(
        async (r) =>
          [
            noticeKey(r.weddingId, r.osnProfileId),
            await digestStopUrl(stopLinks.apiOrigin, key, r),
          ] as const,
      ),
    );
  }).pipe(
    Effect.map((pairs) => new Map(pairs)),
    Effect.catch(() =>
      Effect.logWarning("rsvp digest: stop links not signed — sending without them").pipe(
        Effect.as(new Map<string, string>()),
      ),
    ),
  );
}

function record(result: RsvpDigestResult) {
  const pairs: [RsvpDigestOutcome, number][] = [
    ["sent", result.sent],
    ["failed", result.failed],
    ["no_address", result.noAddress],
    ["lookup_failed", result.lookupFailed],
    ["deferred", result.deferred],
  ];
  for (const [outcome, count] of pairs) if (count > 0) metricRsvpDigestEmails(outcome, count);
}
