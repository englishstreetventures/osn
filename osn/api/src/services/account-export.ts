import * as schema from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, gt, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect, type Schema } from "effect";

import { askWorker, type WorkerCallFailure } from "../lib/ask-worker";
import {
  AiExportAnswer,
  type AiAccountBinding,
  type AiExportCursor,
  type AiExportInput,
  type AiExportPage,
} from "./ai-account";
import { appTarget, DELETION_APPS, type DeletionAppsConfig } from "./deletion-apps";
import {
  SupportExportAnswer,
  type SupportBinding,
  type SupportExportInput,
  type SupportExportPage,
} from "./support-account";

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
  profileApps,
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
  "profile_apps",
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
  "musubi_support.tickets",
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

/** How this tier reaches the Musubi AI Worker, and whether it should. */
export interface AiExportConfig {
  readonly binding: AiExportBinding | null;
  /** `aiExpected` of `services/ai-forgets.ts`: the export then says what it could not read. */
  readonly expected: boolean;
}

/** The Worker's `exportRows`, as the export calls it over the binding. */
export type SupportExportBinding = Pick<SupportBinding, "exportRows">;

/** How this tier reaches the Musubi support Worker, and whether it should. */
export interface SupportExportConfig {
  readonly binding: SupportExportBinding | null;
  /** `supportExpected` of `services/support-forgets.ts`: the export then says what it could not read. */
  readonly expected: boolean;
}

const WORKER_PAGE_TIMEOUT_MS = 10_000;

// WARNING: keep the two together at 31 or less; each page starts a Worker, and a request may start 32 with its own.
const AI_PAGES_AT_MOST = 20;
const SUPPORT_PAGES_AT_MOST = 10;

const PAGE_FAILED = {
  musubi_ai: "Musubi AI export page failed",
  musubi_support: "Musubi support export page failed",
} as const;

type ExportedWorker = keyof typeof PAGE_FAILED;

type PageMissing = WorkerCallFailure | "refused" | "not_bound" | "truncated";

type RunEffect = <A>(effect: Effect.Effect<A>) => Promise<A>;

const missingFrom = (
  worker: ExportedWorker,
  page: number,
  reason: PageMissing,
): Effect.Effect<string> =>
  Effect.logError(PAGE_FAILED[worker], { reason, page }).pipe(
    Effect.as(jsonLine({ degraded: worker, reason })),
  );

const readPage = <Page extends { readonly ok: true }>(
  worker: ExportedWorker,
  page: number,
  call: () => Promise<Page | { readonly ok: false }>,
  answers: Schema.Codec<Page | { readonly ok: false }>,
  timeoutMs: number,
): Effect.Effect<Page | string> =>
  askWorker(call, answers, timeoutMs).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer) : Effect.fail("refused" as const),
    ),
    Effect.catch((reason) => missingFrom(worker, page, reason)),
  );

async function* aiLines(
  db: OsnDb,
  { binding, expected }: AiExportConfig,
  run: RunEffect,
  accountId: string,
  profiles: readonly string[],
  timeoutMs: number,
): AsyncGenerator<string> {
  if (binding === null) {
    if (expected) yield await run(missingFrom("musubi_ai", 1, "not_bound"));
    return;
  }
  const held = await db
    .select({ walletId: aiWallets.walletId })
    .from(aiWallets)
    .where(eq(aiWallets.accountId, accountId));
  const wallet = held[0]?.walletId ?? null;
  let after: AiExportCursor | null = null;
  for (let page = 1; page <= AI_PAGES_AT_MOST; page += 1) {
    const input: AiExportInput = { wallet, profiles, after };
    // eslint-disable-next-line no-await-in-loop -- each page starts after the one before it
    const rows: AiExportPage | string = await run(
      readPage("musubi_ai", page, () => binding.exportRows(input), AiExportAnswer, timeoutMs),
    );
    if (typeof rows === "string") {
      yield rows;
      return;
    }
    const { funds, changes, permissions, freeUse, calls, next } = rows;
    const sections = [
      ["musubi_ai.funds", funds],
      ["musubi_ai.fund_changes", changes],
      ["musubi_ai.permissions", permissions],
      ["musubi_ai.free_use", freeUse],
      ["musubi_ai.calls", calls],
    ] as const;
    for (const [section, records] of sections) {
      for (const record of records) yield jsonLine({ section, record });
    }
    if (next === null) return;
    after = next;
  }
  yield await run(missingFrom("musubi_ai", AI_PAGES_AT_MOST + 1, "truncated"));
}

async function* supportLines(
  { binding, expected }: SupportExportConfig,
  run: RunEffect,
  profiles: readonly string[],
  timeoutMs: number,
): AsyncGenerator<string> {
  if (binding === null) {
    if (expected) yield await run(missingFrom("musubi_support", 1, "not_bound"));
    return;
  }
  let after: string | null = null;
  for (let page = 1; page <= SUPPORT_PAGES_AT_MOST; page += 1) {
    const input: SupportExportInput = after === null ? { profiles } : { profiles, after };
    // eslint-disable-next-line no-await-in-loop -- each page starts after the one before it
    const rows: SupportExportPage | string = await run(
      readPage(
        "musubi_support",
        page,
        () => binding.exportRows(input),
        SupportExportAnswer,
        timeoutMs,
      ),
    );
    if (typeof rows === "string") {
      yield rows;
      return;
    }
    for (const record of rows.tickets)
      yield jsonLine({ section: "musubi_support.tickets", record });
    if (rows.next === null) return;
    after = rows.next;
  }
  yield await run(missingFrom("musubi_support", SUPPORT_PAGES_AT_MOST + 1, "truncated"));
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
  /** The Musubi AI Worker; where the tier does not run it, nothing is written of it. */
  ai: AiExportConfig;
  /** The Musubi support Worker, the same. */
  support: SupportExportConfig;
  /** Runs an effect on the caller's own runtime, so a page of a Worker's that failed reaches its logs. */
  run: RunEffect;
  /** How long one page of the Musubi AI Worker's may take. */
  aiTimeoutMs?: number;
  /** How long one page of the Musubi support Worker's may take. */
  supportTimeoutMs?: number;
}): AsyncGenerator<string> {
  const {
    db,
    accountId,
    downstreams,
    fetchStream,
    ai,
    support,
    run,
    aiTimeoutMs = WORKER_PAGE_TIMEOUT_MS,
    supportTimeoutMs = WORKER_PAGE_TIMEOUT_MS,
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
        _cursor: profileApps.id,
        profileId: profileApps.profileId,
        app: profileApps.app,
        clientName: oauthClients.name,
        scope: profileApps.scope,
        enabledAt: profileApps.enabledAt,
        disabledAt: profileApps.disabledAt,
      })
      .from(profileApps)
      .innerJoin(users, eq(users.id, profileApps.profileId))
      .leftJoin(
        oauthClients,
        or(
          eq(oauthClients.app, profileApps.app),
          and(isNull(oauthClients.app), eq(oauthClients.clientId, profileApps.app)),
        ),
      )
      .where(and(eq(users.accountId, accountId), gt(profileApps.id, cursor)))
      .orderBy(asc(profileApps.id))
      .limit(PAGE_SIZE),
  )) {
    const { _cursor, ...record } = row;
    void _cursor;
    yield jsonLine({ section: "profile_apps", record });
  }

  const replacedBy = db
    .select({ id: profileApps.id })
    .from(profileApps)
    .innerJoin(users, eq(users.id, profileApps.profileId))
    .where(
      and(
        eq(users.accountId, accountId),
        eq(profileApps.app, sql`coalesce(${oauthClients.app}, ${oauthConsents.clientId})`),
      ),
    );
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
      .where(
        and(
          eq(oauthConsents.accountId, accountId),
          gt(oauthConsents.id, cursor),
          notExists(replacedBy),
        ),
      )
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

  yield* aiLines(db, ai, run, accountId, profileIds, aiTimeoutMs);
  yield* supportLines(support, run, profileIds, supportTimeoutMs);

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
