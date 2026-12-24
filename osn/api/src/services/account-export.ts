import * as schema from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Duration, Effect, Option, Schema } from "effect";

import type { AiAccountBinding, AiExportCursor } from "../worker-app";
import { appTarget, DELETION_APPS, type DeletionAppsConfig } from "./deletion-apps";

const {
  accounts,
  aiWallets,
  blocks,
  connections,
  deletionJobs,
  emailChanges,
  oauthClients,
  oauthConsents,
  organisationInvites,
  organisationMembers,
  organisations,
  passkeys,
  recoveryCodes,
  securityEvents,
  sessions,
  totpCredentials,
  users,
} = schema;

type OsnDb = DbService["db"];

const PAGE_SIZE = 500;

const EXPORT_SECTIONS = [
  "account",
  "profiles",
  "passkeys",
  "sessions",
  "security_events",
  "recovery_codes",
  "email_changes",
  "oidc_consents",
  "oidc_clients_owned",
  "connections",
  "blocks",
  "organisations",
  "organisation_invites",
  "musubi_ai.funds",
  "musubi_ai.fund_changes",
  "musubi_ai.permissions",
  "musubi_ai.free_use",
  "musubi_ai.calls",
  "pulse.rsvps",
  "pulse.events_hosted",
  "pulse.close_friends",
  "pulse.enrolment",
  "zap.chats",
  "cire.weddings",
] as const;

/** A downstream service to fan the export out to over ARC. */
export interface ExportDownstream {
  /** Bundle namespace + degraded-line label, e.g. "pulse" | "zap". */
  readonly namespace: string;
  /**
   * Full URL of the downstream's `/internal/account-export` endpoint, or null
   * on a deployed tier that names no address for it: its section is then a
   * degraded line.
   */
  readonly url: string | null;
  /** ARC audience of the downstream, e.g. "pulse-api" | "zap-api". */
  readonly audience: string;
}

/**
 * The apps the export asks for their sections, from the deletion's app
 * settings: every app this tier runs. An app the tier does not run has no
 * section; one a deployed tier names no address for is a degraded line.
 */
export function exportDownstreams(config: DeletionAppsConfig): ExportDownstream[] {
  return DELETION_APPS.flatMap((entry): ExportDownstream[] => {
    const target = appTarget(config, entry.app);
    if (target.kind === "skip") return [];
    return [
      {
        namespace: entry.app,
        url: target.kind === "url" ? `${target.url}/internal/account-export` : null,
        audience: entry.audience,
      },
    ];
  });
}

const jsonLine = (o: unknown): string => `${JSON.stringify(o)}\n`;

interface HeldProfile {
  readonly handle: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

const stringOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

const isHeldEntry = (v: unknown): v is HeldProfile & { readonly id: string } =>
  typeof v === "object" &&
  v !== null &&
  "id" in v &&
  typeof v.id === "string" &&
  "handle" in v &&
  typeof v.handle === "string" &&
  "displayName" in v &&
  stringOrNull(v.displayName) &&
  "avatarUrl" in v &&
  stringOrNull(v.avatarUrl);

/**
 * The profiles in a deletion job's `restore` record, by profile id: what the
 * soft delete redacted, which the person still owns while the deletion is
 * pending. An entry not in the shape the soft delete writes is left out, and
 * a record that does not parse reads as empty, so the export then shows the
 * rows as they stand.
 */
export function heldProfiles(restore: string | null): Map<string, HeldProfile> {
  const held = new Map<string, HeldProfile>();
  if (restore === null) return held;
  let parsed: unknown;
  try {
    parsed = JSON.parse(restore);
  } catch {
    return held;
  }
  if (typeof parsed !== "object" || parsed === null || !("profiles" in parsed)) return held;
  const { profiles } = parsed;
  if (!Array.isArray(profiles)) return held;
  for (const entry of profiles as unknown[]) {
    if (!isHeldEntry(entry)) continue;
    held.set(entry.id, {
      handle: entry.handle,
      displayName: entry.displayName,
      avatarUrl: entry.avatarUrl,
    });
  }
  return held;
}

async function* keyset<R extends { _cursor: string }>(
  fetchPage: (cursor: string) => Promise<R[]>,
): AsyncGenerator<R> {
  let cursor = "";
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- pages are inherently sequential (cursor depends on the prior page)
    const rows = await fetchPage(cursor);
    for (const row of rows) yield row;
    if (rows.length < PAGE_SIZE) return;
    cursor = rows[rows.length - 1]!._cursor;
  }
}

async function* inviteLines(
  db: OsnDb,
  profileIds: string[],
  direction: "received" | "sent",
): AsyncGenerator<string> {
  const received = direction === "received";
  const party = received ? organisationInvites.profileId : organisationInvites.invitedBy;
  const otherColumn = received ? organisationInvites.invitedBy : organisationInvites.profileId;
  const other = alias(users, "invite_other");
  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: organisationInvites.id,
        organisationHandle: organisations.handle,
        otherHandle: other.handle,
        kind: organisationInvites.kind,
        role: organisationInvites.role,
        createdAt: organisationInvites.createdAt,
        expiresAt: organisationInvites.expiresAt,
      })
      .from(organisationInvites)
      .innerJoin(organisations, eq(organisations.id, organisationInvites.organisationId))
      .innerJoin(other, eq(other.id, otherColumn))
      .where(and(inArray(party, jsonEachIn(profileIds)), gt(organisationInvites.id, cursor)))
      .orderBy(asc(organisationInvites.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, otherHandle, organisationHandle, ...rest } = row;
    void _cursor;
    const named = received ? { inviterHandle: otherHandle } : { inviteeHandle: otherHandle };
    yield jsonLine({
      section: "organisation_invites",
      record: { direction, organisationHandle, ...named, ...rest },
    });
  }
}

async function* fanOutSection(
  ds: ExportDownstream,
  accountId: string,
  profileIds: string[],
  fetchStream: (ds: ExportDownstream, body: unknown) => Promise<Response>,
): AsyncGenerator<string> {
  if (ds.url === null) {
    yield jsonLine({ degraded: ds.namespace, reason: "not_configured" });
    return;
  }
  try {
    const res = await fetchStream(ds, { account_id: accountId, profile_ids: profileIds });
    if (!res.ok) {
      yield jsonLine({ degraded: ds.namespace, reason: `http_${res.status}` });
      return;
    }
    const body = res.body;
    if (!body) {
      yield jsonLine({ degraded: ds.namespace, reason: "no_response_body" });
      return;
    }
    const decoder = new TextDecoder();
    let buf = "";
    for await (const value of body) {
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (l.trim()) yield `${l}\n`;
      }
    }
    const tail = buf.trim();
    if (tail) yield `${tail}\n`;
  } catch (e) {
    yield jsonLine({
      degraded: ds.namespace,
      reason: e instanceof Error ? e.message : "fan_out_failed",
    });
  }
}

/** The Worker's `exportRows`, as the export calls it over the binding. */
export type AiExportBinding = Pick<AiAccountBinding, "exportRows">;

const AI_PAGE_TIMEOUT_MS = 10_000;

const AI_PAGES_AT_MOST = 20;

const Whole = Schema.Int;

const Text = Schema.String;

const AiPage = Schema.Struct({
  ok: Schema.Literal(true),
  funds: Schema.Array(
    Schema.Struct({
      kind: Text,
      group: Schema.NullOr(Text),
      amount: Whole,
      startsAt: Schema.NullOr(Whole),
      endsAt: Schema.NullOr(Whole),
      createdAt: Whole,
    }),
  ),
  changes: Schema.Array(Schema.Struct({ source: Text, amount: Whole, createdAt: Whole })),
  permissions: Schema.Array(
    Schema.Struct({
      id: Text,
      product: Text,
      loan: Schema.Boolean,
      profile: Schema.NullOr(Text),
      group: Schema.NullOr(Text),
      monthlyLimit: Whole,
      used: Whole,
      endedAt: Schema.NullOr(Whole),
    }),
  ),
  freeUse: Schema.Array(Schema.Struct({ product: Text, profile: Text, spent: Whole })),
  calls: Schema.Array(
    Schema.Union([
      Schema.Struct({
        ranBy: Schema.Literal("you"),
        feature: Text,
        model: Schema.NullOr(Text),
        paidBy: Text,
        group: Schema.NullOr(Text),
        charged: Schema.NullOr(Whole),
        inputTokens: Schema.NullOr(Whole),
        outputTokens: Schema.NullOr(Whole),
        outcome: Text,
        at: Whole,
      }),
      Schema.Struct({
        ranBy: Schema.Literals(["someone_else", "no_longer_known"]),
        paidBy: Text,
        charged: Whole,
        day: Whole,
      }),
    ]),
  ),
  next: Schema.NullOr(Schema.Struct({ at: Whole, row: Whole })),
});

const AiRefusal = Schema.Struct({ ok: Schema.Literal(false) });

/** What the Worker answers for one page, decoded before any of it is written: a field this names is written, and no other. */
export type AiExportAnswer = typeof AiPage.Type | typeof AiRefusal.Type;

type AiMissing = "threw" | "timed_out" | "refused" | "answer_outside_contract";

const readAiPage = (
  call: () => Promise<AiExportAnswer>,
  timeoutMs: number,
): Promise<typeof AiPage.Type | AiMissing> =>
  Effect.runPromise(
    Effect.tryPromise({ try: call, catch: () => "threw" as const }).pipe(
      Effect.map((answer) =>
        Schema.is(AiRefusal)(answer)
          ? ("refused" as const)
          : Option.getOrElse(
              Schema.decodeUnknownOption(AiPage)(answer),
              () => "answer_outside_contract" as const,
            ),
      ),
      Effect.timeoutOrElse({
        duration: Duration.millis(timeoutMs),
        orElse: () => Effect.succeed("timed_out" as const),
      }),
      Effect.catch((reason) => Effect.succeed(reason)),
    ),
  );

async function* aiLines(
  db: OsnDb,
  ai: AiExportBinding,
  accountId: string,
  profiles: readonly string[],
  timeoutMs: number,
): AsyncGenerator<string> {
  const missing = (reason: AiMissing | "truncated") => jsonLine({ degraded: "musubi_ai", reason });
  const held = await db
    .select({ walletId: aiWallets.walletId })
    .from(aiWallets)
    .where(eq(aiWallets.accountId, accountId));
  const wallet = held[0]?.walletId ?? null;
  let after: AiExportCursor | null = null;
  for (let page = 0; page < AI_PAGES_AT_MOST; page += 1) {
    const input = { wallet, profiles, after };
    // eslint-disable-next-line no-await-in-loop -- each page starts after the one before it
    const rows = await readAiPage(() => ai.exportRows(input), timeoutMs);
    if (typeof rows === "string") {
      yield missing(rows);
      return;
    }
    const sections = [
      ["musubi_ai.funds", rows.funds],
      ["musubi_ai.fund_changes", rows.changes],
      ["musubi_ai.permissions", rows.permissions],
      ["musubi_ai.free_use", rows.freeUse],
      ["musubi_ai.calls", rows.calls],
    ] as const;
    for (const [section, records] of sections) {
      for (const record of records) yield jsonLine({ section, record });
    }
    if (rows.next === null) return;
    after = rows.next;
  }
  yield missing("truncated");
}

/**
 * Async generator of NDJSON lines for the full export bundle. The route wraps
 * this in a {@link ReadableStream} via {@link ndjsonStream}.
 */
export async function* exportLines(opts: {
  db: OsnDb;
  accountId: string;
  downstreams: ExportDownstream[];
  /** Injected so tests can stub the fan-out without a live downstream. */
  fetchStream: (ds: ExportDownstream, body: unknown) => Promise<Response>;
  /** The Musubi AI Worker; none where the tier does not run it, and nothing is written of it. */
  ai?: AiExportBinding | null;
  /** How long one page of the Worker's may take. */
  aiTimeoutMs?: number;
}): AsyncGenerator<string> {
  const {
    db,
    accountId,
    downstreams,
    fetchStream,
    ai = null,
    aiTimeoutMs = AI_PAGE_TIMEOUT_MS,
  } = opts;

  yield jsonLine({ version: 1, sections: [...EXPORT_SECTIONS] });

  const acct = await db
    .select({
      email: accounts.email,
      passkeyUserId: accounts.passkeyUserId,
      maxProfiles: accounts.maxProfiles,
      createdAt: accounts.createdAt,
      updatedAt: accounts.updatedAt,
      restore: deletionJobs.restore,
    })
    .from(accounts)
    .leftJoin(deletionJobs, eq(deletionJobs.accountId, accounts.id))
    .where(eq(accounts.id, accountId))
    .limit(1);
  if (acct[0]) {
    const { restore, ...record } = acct[0];
    void restore;
    yield jsonLine({ section: "account", record });
  }

  const held =
    acct[0]?.restore != null ? heldProfiles(acct[0].restore) : new Map<string, HeldProfile>();

  const profileIds: string[] = [];
  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: users.id,
        id: users.id,
        handle: users.handle,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        isDefault: users.isDefault,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(and(eq(users.accountId, accountId), gt(users.id, cursor)))
      .orderBy(asc(users.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    profileIds.push(record.id);
    const before = held.get(record.id);
    yield jsonLine({ section: "profiles", record: before ? { ...record, ...before } : record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: passkeys.id,
        id: passkeys.id,
        label: passkeys.label,
        aaguid: passkeys.aaguid,
        backupEligible: passkeys.backupEligible,
        backupState: passkeys.backupState,
        lastUsedAt: passkeys.lastUsedAt,
        createdAt: passkeys.createdAt,
      })
      .from(passkeys)
      .where(and(eq(passkeys.accountId, accountId), gt(passkeys.id, cursor)))
      .orderBy(asc(passkeys.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "passkeys", record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: totpCredentials.id,
        id: totpCredentials.id,
        label: totpCredentials.label,
        confirmedAt: totpCredentials.confirmedAt,
        lastUsedAt: totpCredentials.lastUsedAt,
        createdAt: totpCredentials.createdAt,
      })
      .from(totpCredentials)
      .where(and(eq(totpCredentials.accountId, accountId), gt(totpCredentials.id, cursor)))
      .orderBy(asc(totpCredentials.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "totp", record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: sessions.id,
        uaLabel: sessions.uaLabel,
        signedInAt:
          sql<number>`coalesce(${sessions.authenticatedAt}, ${sessions.createdAt})`.mapWith(Number),
        lastUsedAt: sessions.lastUsedAt,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .where(and(eq(sessions.accountId, accountId), gt(sessions.id, cursor)))
      .orderBy(asc(sessions.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "sessions", record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: securityEvents.id,
        kind: securityEvents.kind,
        createdAt: securityEvents.createdAt,
        acknowledgedAt: securityEvents.acknowledgedAt,
        uaLabel: securityEvents.uaLabel,
        ipHash: securityEvents.ipHash,
      })
      .from(securityEvents)
      .where(and(eq(securityEvents.accountId, accountId), gt(securityEvents.id, cursor)))
      .orderBy(asc(securityEvents.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "security_events", record });
  }

  const codes = await db
    .select({ usedAt: recoveryCodes.usedAt })
    .from(recoveryCodes)
    .where(eq(recoveryCodes.accountId, accountId));
  yield jsonLine({
    section: "recovery_codes",
    record: { total: codes.length, used: codes.filter((c) => c.usedAt !== null).length },
  });

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: emailChanges.id,
        previousEmail: emailChanges.previousEmail,
        newEmail: emailChanges.newEmail,
        completedAt: emailChanges.completedAt,
      })
      .from(emailChanges)
      .where(and(eq(emailChanges.accountId, accountId), gt(emailChanges.id, cursor)))
      .orderBy(asc(emailChanges.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "email_changes", record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: oauthConsents.id,
        clientId: oauthConsents.clientId,
        clientName: oauthClients.name,
        profileId: oauthConsents.profileId,
        scope: oauthConsents.scope,
        grantedAt: oauthConsents.grantedAt,
        revokedAt: oauthConsents.revokedAt,
      })
      .from(oauthConsents)
      .leftJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
      .where(and(eq(oauthConsents.accountId, accountId), gt(oauthConsents.id, cursor)))
      .orderBy(asc(oauthConsents.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "oidc_consents", record });
  }

  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: oauthClients.id,
        clientId: oauthClients.clientId,
        name: oauthClients.name,
        redirectUris: oauthClients.redirectUris,
        sectorIdentifier: oauthClients.sectorIdentifier,
        createdAt: oauthClients.createdAt,
        disabledAt: oauthClients.disabledAt,
      })
      .from(oauthClients)
      .where(and(eq(oauthClients.ownerAccountId, accountId), gt(oauthClients.id, cursor)))
      .orderBy(asc(oauthClients.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "oidc_clients_owned", record });
  }

  if (profileIds.length > 0) {
    const reqU = alias(users, "req_u");
    const addU = alias(users, "add_u");
    for await (const row of keyset(async (cursor) =>
      db
        .select({
          _cursor: connections.id,
          requesterHandle: reqU.handle,
          addresseeHandle: addU.handle,
          status: connections.status,
          createdAt: connections.createdAt,
          updatedAt: connections.updatedAt,
        })
        .from(connections)
        .innerJoin(reqU, eq(reqU.id, connections.requesterId))
        .innerJoin(addU, eq(addU.id, connections.addresseeId))
        .where(
          and(
            or(
              inArray(connections.requesterId, jsonEachIn(profileIds)),
              inArray(connections.addresseeId, jsonEachIn(profileIds)),
            ),
            gt(connections.id, cursor),
          ),
        )
        .orderBy(asc(connections.id))
        .limit(PAGE_SIZE),
    )) {
      const { _cursor, ...record } = row;
      void _cursor;
      yield jsonLine({ section: "connections", record });
    }

    for await (const row of keyset(async (cursor) =>
      db
        .select({
          _cursor: blocks.id,
          blockedHandle: users.handle,
          createdAt: blocks.createdAt,
        })
        .from(blocks)
        .innerJoin(users, eq(users.id, blocks.blockedId))
        .where(and(inArray(blocks.blockerId, jsonEachIn(profileIds)), gt(blocks.id, cursor)))
        .orderBy(asc(blocks.id))
        .limit(PAGE_SIZE),
    )) {
      const { _cursor, ...record } = row;
      void _cursor;
      yield jsonLine({ section: "blocks", record });
    }

    for await (const row of keyset(async (cursor) =>
      db
        .select({
          _cursor: organisations.id,
          handle: organisations.handle,
          name: organisations.name,
          createdAt: organisations.createdAt,
        })
        .from(organisations)
        .where(
          and(inArray(organisations.ownerId, jsonEachIn(profileIds)), gt(organisations.id, cursor)),
        )
        .orderBy(asc(organisations.id))
        .limit(PAGE_SIZE),
    )) {
      const { _cursor, ...rest } = row;
      void _cursor;
      yield jsonLine({ section: "organisations", record: { ...rest, role: "owner" } });
    }

    for await (const row of keyset(async (cursor) =>
      db
        .select({
          _cursor: organisationMembers.id,
          handle: organisations.handle,
          name: organisations.name,
          role: organisationMembers.role,
        })
        .from(organisationMembers)
        .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
        .where(
          and(
            inArray(organisationMembers.profileId, jsonEachIn(profileIds)),
            gt(organisationMembers.id, cursor),
          ),
        )
        .orderBy(asc(organisationMembers.id))
        .limit(PAGE_SIZE),
    )) {
      const { _cursor, ...record } = row;
      void _cursor;
      yield jsonLine({ section: "organisations", record });
    }

    yield* inviteLines(db, profileIds, "received");
    yield* inviteLines(db, profileIds, "sent");
  }

  if (ai !== null) yield* aiLines(db, ai, accountId, profileIds, aiTimeoutMs);

  for (const ds of downstreams) {
    yield* fanOutSection(ds, accountId, profileIds, fetchStream);
  }

  yield jsonLine({ end: true });
}

/** Wraps an NDJSON line generator as a byte {@link ReadableStream}. */
export function ndjsonStream(gen: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await gen.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(value));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      await gen.return?.(undefined);
    },
  });
}
