/**
 * The DSAR data export: GDPR Art. 15 (access) and Art. 20 (portability).
 *
 * Produces the `GET /account/export` bundle as a streamed **NDJSON** envelope
 * so the response never materialises the full dataset in memory:
 *
 *   {"version":1,"sections":[...]}          ← header (first line)
 *   {"section":"account","record":{...}}    ← one object per line
 *   {"section":"profiles","record":{...}}
 *   ...
 *   {"degraded":"zap","reason":"..."}        ← emitted if a bridge fails
 *   {"end":true}                             ← terminator (last line)
 *
 * Every multi-row osn section is read with **keyset pagination**
 * (`LIMIT 500 WHERE id > :cursor ORDER BY id`) — no OFFSET — so a large table
 * streams in bounded batches. The `pulse.*`, `zap.*` and `cire.*` sections are
 * fetched via ARC (`POST /internal/account-export`, scope `account:export`)
 * from every app in `DELETION_APPS`, and their NDJSON sub-bundles are piped
 * through line-by-line.
 *
 * Privacy invariant (P6 / [[identity-model]]): the internal `accountId` is the
 * multi-account correlation key and MUST NOT appear anywhere in the output —
 * it is used only as the internal join key. See `osn/api/tests/privacy.test.ts`.
 *
 * The wire contract is locked in `[[wiki/compliance/dsar]]`.
 */

import * as schema from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { appTarget, DELETION_APPS, type DeletionAppsConfig } from "./deletion-apps";

const {
  accounts,
  blocks,
  connections,
  deletionJobs,
  emailChanges,
  oauthClients,
  oauthConsents,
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

/** Keyset page size. Matches the locked DSAR contract (`LIMIT 500`). */
const PAGE_SIZE = 500;

/**
 * The sections the bundle can contain, advertised in the header line so a
 * consumer knows the full shape up front. `pulse.*`, `zap.*` and `cire.*` are
 * attempted via ARC fan-out and may instead surface a `{"degraded":...}` line.
 * `cire.weddings` lists the person's seats on cire weddings, with a link to
 * download a wedding they own; the wedding's own data is in that download.
 */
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

/** A profile as it stood before the soft delete redacted it. */
interface HeldProfile {
  readonly handle: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

const stringOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

/** One entry of `restore.profiles`, in the shape the soft delete writes it. */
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
 * a record that does not parse reads as empty: the export then shows the rows
 * as they stand, and a cancel puts back no display name for such a profile.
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

/**
 * Drives one keyset-paginated section: repeatedly fetches pages of at most
 * {@link PAGE_SIZE} rows whose cursor column is strictly greater than the last
 * seen, yielding each row. `fetchPage` must return rows ordered ascending by
 * their `_cursor`.
 */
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

/**
 * Streams a downstream service's NDJSON sub-bundle line-by-line into the outer
 * envelope. On any failure (unreachable, non-2xx, mid-stream error) yields a
 * single `{"degraded":<namespace>,...}` record instead so the user gets a
 * partial bundle with a visible gap rather than a truncated stream.
 */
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
    // Defence-in-depth: the default `fetchStream` (`arcFetchStream`) already
    // throws on a non-2xx status, but this guard keeps `fanOutSection` honest
    // for any injected fetcher — a downstream error body must degrade, never
    // be piped into the user's bundle as if it were real records.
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
    // Async iteration rather than a reader loop: a stream arrives one chunk at
    // a time, so there is no set of promises to run together here. Leaving the
    // loop — by a throw, or by the consumer abandoning this generator — runs
    // the iterator's `return()`, which cancels the stream and stops the
    // downstream sending the rest of a bundle nobody is reading.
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
}): AsyncGenerator<string> {
  const { db, accountId, downstreams, fetchStream } = opts;

  yield jsonLine({ version: 1, sections: [...EXPORT_SECTIONS] });

  // account — singleton. Explicit field list; NEVER the internal accountId.
  // The deletion job's restore record comes with it, by the job's key: a row
  // only while a deletion is pending, and read only to show the profiles
  // below.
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

  // While a deletion is pending the soft delete has redacted each profile's
  // handle, display name and avatar; the person still owns them until the
  // hard delete, so the export shows them from the job's restore record.
  const held =
    acct[0]?.restore != null ? heldProfiles(acct[0].restore) : new Map<string, HeldProfile>();

  // profiles — also collects the owned profileIds used to scope graph sections
  // and the downstream fan-out.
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

  // passkeys — metadata only (never credentialId / publicKey).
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

  // totp — metadata only. The shared secret and its ciphertext are never
  // exported: a DSAR response is a document the subject may forward anywhere,
  // and the secret is a live credential, not a record about them. `lastUsedAt`
  // sits on the same footing as `passkeys.last_used_at`, and `lastUsedStep` is
  // replay state rather than personal data, so it stays out too.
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

  // sessions — coarse device metadata: the UA label; when the device signed in
  // (`signedInAt`, as Settings shows it: `authenticated_at`, kept across
  // renewals, else `created_at`); when it was last used; and when the row was
  // written (`createdAt`, the sign-in or the last renewal).
  for await (const row of keyset(async (cursor) =>
    db
      .select({
        _cursor: sessions.id,
        uaLabel: sessions.uaLabel,
        signedInAt: sql<number>`coalesce(${sessions.authenticatedAt}, ${sessions.createdAt})`,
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

  // security_events — with the device label and the peppered IP hash each
  // event keeps, as `GET /account/security-events` shows them.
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

  // recovery_codes — counts only (never the hashes). Bounded set (≤10 rows).
  const codes = await db
    .select({ usedAt: recoveryCodes.usedAt })
    .from(recoveryCodes)
    .where(eq(recoveryCodes.accountId, accountId));
  yield jsonLine({
    section: "recovery_codes",
    record: { total: codes.length, used: codes.filter((c) => c.usedAt !== null).length },
  });

  // email_changes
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

  // oidc_consents — the apps this account authorised via the OIDC provider.
  // Revoked grants are included with their `revokedAt`: the
  // history of a withdrawal is still the person's data. Left join — a consent
  // outlives a hand-deleted client row, so the name may be null.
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

  // oidc_clients_owned — relying parties this account registered via
  // POST /oidc/clients. Ownership is the account's own data (Art. 15);
  // never the secret hash, never the internal accountId.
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

  // connections — both directions, resolved to the peers' handles (not ids).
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

    // blocks — only those this account's profiles created.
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

    // organisations — owned (role "owner") …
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

    // … and memberships (role from the membership row).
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
  }

  // pulse.* / zap.* / cire.* — ARC fan-out, streamed sub-bundles, degraded-tolerant.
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
