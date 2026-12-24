import {
  emailConfirmationAsks,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  ownerNoticeBudget,
} from "@cire/db";
import type { EmailService, SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect, type Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor, mailboxTag } from "../../src/lib/guest-comms-links";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import {
  type GuestCommsLinks,
  type GuestCommsSendOptions,
  guestCommsService,
  type HostSend,
  type SeatSend,
} from "../../src/services/guest-comms";
import { insertWedding } from "./wedding";

/** The wedding {@link guestMailDb} holds. */
export const WEDDING = "wed_mail";
/** The host {@link hostSend} sends for. */
export const HOST = "usr_host";
/** When every seat here gave its address, and every send runs, unless told otherwise. */
export const NOW = Temporal.Instant.from("2026-12-15T10:00:00Z");
/** {@link NOW}'s UTC day. */
export const TODAY = "2026-12-15";

/** `ms` after {@link NOW}. */
export const later = (ms: number): Temporal.Instant => NOW.add({ milliseconds: ms });

/** `at` for a column that still holds a `Date`. */
export const dateOf = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

/** Links under a test key. */
export const LINKS: GuestCommsLinks = {
  apiOrigin: "https://api.example.test",
  keys: guestLinkKeysFor("guest-link-secret-for-tests-0123456789")!,
  privacyNoticeUrl: "https://invite.example.test/privacy",
};

/** An empty database with one wedding, which `owners` own. */
export function guestMailDb(owners: readonly string[] = []): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, { id: WEDDING, slug: "ama-jonah", displayName: "Ama & Jonah", owners });
  return db;
}

let sequence = 0;

/** A guest household. Returns its id. */
export function household(db: TestDb, weddingId = WEDDING): string {
  sequence += 1;
  const id = `fam_${String(sequence).padStart(5, "0")}`;
  db.insert(families)
    .values({
      id,
      weddingId,
      publicId: `PUB-${sequence}`,
      familyName: `Family ${sequence}`,
      kind: "guest",
      createdAt: dateOf(NOW),
      updatedAt: dateOf(NOW),
    })
    .run();
  return id;
}

/** A seat whose guest gave `email` themselves at `givenAt`. Returns its id. */
export async function seat(
  db: TestDb,
  familyId: string,
  email: string,
  { weddingId = WEDDING, givenAt = NOW }: { weddingId?: string; givenAt?: Temporal.Instant } = {},
): Promise<string> {
  sequence += 1;
  const id = `gst_${String(sequence).padStart(5, "0")}`;
  db.insert(guests)
    .values({
      id,
      familyId,
      firstName: `Guest ${sequence}`,
      sortOrder: sequence,
      email,
      emailHash: await hashGuestEmail(weddingId, email),
      emailSource: "guest",
      emailConsentAt: dateOf(givenAt),
      createdAt: dateOf(NOW),
      updatedAt: dateOf(NOW),
    })
    .run();
  return id;
}

/** `email` was unsubscribed from the wedding a day before {@link NOW}. */
export async function unsubscribed(db: TestDb, email: string, weddingId = WEDDING): Promise<void> {
  db.insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId,
      emailHash: mailboxKey(await hashGuestEmail(weddingId, email)),
      guestId: null,
      reason: "unsubscribed",
      createdAt: later(-86_400_000),
    })
    .run();
}

const compose = () => ({
  template: "guest-address-saved" as const,
  data: { invitationUrl: "https://invite.example.test/cire/invite?slug=ama-jonah" },
});

/** A host's save-the-date to the whole wedding. */
export const hostSend = (over: Partial<HostSend> = {}): HostSend => ({
  weddingId: WEDDING,
  kind: "save_the_date",
  households: "all",
  hostOsnProfileId: HOST,
  compose,
  ...over,
});

/** The email one seat's own save sends. */
export const seatSend = (guestId: string, over: Partial<SeatSend> = {}): SeatSend => ({
  weddingId: WEDDING,
  kind: "address_saved",
  guestId,
  savedAt: NOW,
  sendId: crypto.randomUUID(),
  again: false,
  compose,
  ...over,
});

const options = (over: Partial<GuestCommsSendOptions>): GuestCommsSendOptions => ({
  links: LINKS,
  now: NOW,
  timeout: "30 millis",
  restoreStop: { bucket: undefined, deployed: false },
  ...over,
});

/** Runs one send through `layer`. */
export const send = (
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  request: HostSend | SeatSend,
  over: Partial<GuestCommsSendOptions> = {},
) =>
  Effect.runPromise(
    guestCommsService
      .send(request, options(over))
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );

/** What a host send would do. */
export const preview = (
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  request: HostSend,
  over: Partial<GuestCommsSendOptions> = {},
) =>
  Effect.runPromise(
    guestCommsService
      .preview(request, options(over))
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );

/** Every address a fake transport's calls went to, in order. */
export const sentTo = (calls: readonly { inputs: readonly SendEmailInput[] }[]): string[] =>
  calls.flatMap((call) => call.inputs.map((input) => input.to));

/** A seat's log rows as `kind result/reason`, sorted. */
export const logOf = (db: TestDb, guestId: string): string[] =>
  db
    .select()
    .from(guestCommsLog)
    .where(eq(guestCommsLog.guestId, guestId))
    .all()
    .map((row) => `${row.kind} ${row.result}/${row.reason ?? ""}`)
    .toSorted();

/** The day counters' keys, for {@link HOST}, {@link WEDDING} and one mailbox. */
export async function counterKeys(email: string, host = HOST, weddingId = WEDDING) {
  const tag = await mailboxTag((await LINKS.keys()).mailbox, email);
  return {
    host: `guest-mail:${host}`,
    pair: `guest-mail-by:${host}:${tag}`,
    mailbox: `guest-mail-to:${tag}`,
    wedding: `guest-mail-wedding:${weddingId}`,
    weddingPair: `guest-mail-wedding-to:${weddingId}:${tag}`,
    owner: `guest-mail-saves:${host}`,
    saves: `guest-mail-saves-to:${tag}`,
  };
}

/** What `key` has counted on `day`; 0 with no row. */
export const spent = (db: TestDb, key: string, day = TODAY): number =>
  db
    .select({ sent: ownerNoticeBudget.sent })
    .from(ownerNoticeBudget)
    .where(and(eq(ownerNoticeBudget.key, key), eq(ownerNoticeBudget.day, day)))
    .get()?.sent ?? 0;

/** Sets what `key` has counted on `day`. */
export const spend = (db: TestDb, key: string, sent: number, day = TODAY): void =>
  void db
    .insert(ownerNoticeBudget)
    .values({ key, day, sent })
    .onConflictDoUpdate({
      target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
      set: { sent },
    })
    .run();

/** The wedding's record of the asks made of `email`'s mailbox. */
export const askOf = async (db: TestDb, email: string, weddingId = WEDDING) =>
  db
    .select()
    .from(emailConfirmationAsks)
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, weddingId),
        eq(emailConfirmationAsks.mailboxHash, mailboxKey(await hashGuestEmail(weddingId, email))),
      ),
    )
    .get();

/** The wedding asked `email`'s mailbox once, at `at`. */
export const askedAt = async (db: TestDb, email: string, at: Temporal.Instant): Promise<void> =>
  void db
    .insert(emailConfirmationAsks)
    .values({
      weddingId: WEDDING,
      mailboxHash: mailboxKey(await hashGuestEmail(WEDDING, email)),
      requests: 1,
      requestedAt: at,
    })
    .run();
