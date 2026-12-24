import { accounts, passkeys, securityEvents } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { commitBatch, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import { and, desc, eq, notExists, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { forkBackground } from "../../lib/background";
import { bound } from "../../lib/bound";
import { now, toEpochSeconds } from "../../lib/clock";
import { metricSecurityEventRecorded, withPasskeyOp } from "../../metrics";
import type { AuthContext } from "./context";
import { AuthError, DatabaseError, ValidationError } from "./errors";
import { genId, PasskeyLabelSchema } from "./helpers";
import type { SecurityEventsModule } from "./security-events";
import type { SessionsModule } from "./sessions";
import type { PasskeySummary, SessionMeta } from "./types";
import { storedTransports } from "./webauthn-options";

export function createPasskeyManagementModule(
  ctx: AuthContext,
  sessions_: SessionsModule,
  securityEventsModule: SecurityEventsModule,
) {
  const { hashIp } = ctx;
  const { invalidateOtherAccountSessions } = sessions_;
  const notifyPasskeyDeletedByAccountId = (accountId: string) =>
    securityEventsModule.notifySecurityEventByAccountId(
      accountId,
      "passkey_delete",
      "passkey-removed",
      {},
    );

  const listPasskeys = (
    accountId: string,
  ): Effect.Effect<{ passkeys: PasskeySummary[] }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: passkeys.id,
              label: passkeys.label,
              aaguid: passkeys.aaguid,
              transports: passkeys.transports,
              backupEligible: passkeys.backupEligible,
              backupState: passkeys.backupState,
              createdAt: passkeys.createdAt,
              lastUsedAt: passkeys.lastUsedAt,
            })
            .from(passkeys)
            .where(eq(passkeys.accountId, accountId))
            .orderBy(desc(passkeys.lastUsedAt), desc(passkeys.createdAt)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return {
        passkeys: rows.map((row) => ({
          id: row.id,
          label: row.label,
          aaguid: row.aaguid,
          transports: storedTransports(row.transports) ?? null,
          backupEligible: row.backupEligible,
          backupState: row.backupState,
          createdAt: Math.floor(row.createdAt.getTime() / 1000),
          lastUsedAt: row.lastUsedAt,
        })),
      };
    }).pipe(withPasskeyOp("list"));

  const renamePasskey = (
    accountId: string,
    passkeyId: string,
    label: string,
  ): Effect.Effect<void, AuthError | ValidationError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const trimmed = label.trim();
      yield* Schema.decodeUnknownEffect(PasskeyLabelSchema)(trimmed).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      if (!/^pk_[a-f0-9]{12}$/.test(passkeyId)) {
        return yield* Effect.fail(new AuthError({ message: "Passkey not found" }));
      }
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .update(passkeys)
            .set({ label: trimmed, updatedAt: nowSec })
            .where(and(eq(passkeys.id, passkeyId), eq(passkeys.accountId, accountId))),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const affected = rowsChanged(result);
      if (affected === 0) {
        return yield* Effect.fail(new AuthError({ message: "Passkey not found" }));
      }
    }).pipe(withPasskeyOp("rename"));

  const deletePasskey = (
    accountId: string,
    passkeyId: string,
    currentSessionHash: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<{ remaining: number }, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      if (!/^pk_[a-f0-9]{12}$/.test(passkeyId)) {
        return yield* Effect.fail(new AuthError({ message: "Passkey not found" }));
      }
      const { db } = yield* Db;

      const nowSec = toEpochSeconds(now());

      type TxResult =
        | { ok: true; remaining: number }
        | { ok: false; reason: "not_found" | "lockout" };
      const accountPasskeys = yield* Effect.tryPromise({
        try: () =>
          db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const exists = accountPasskeys.some((r) => r.id === passkeyId);
      const txResult: TxResult = !exists
        ? { ok: false, reason: "not_found" }
        : accountPasskeys.length <= 1
          ? { ok: false, reason: "lockout" }
          : { ok: true, remaining: accountPasskeys.length - 1 };

      if (txResult.ok) {
        yield* Effect.tryPromise({
          try: () =>
            commitBatch(db, [
              db
                .delete(passkeys)
                .where(
                  and(
                    eq(passkeys.id, passkeyId),
                    eq(passkeys.accountId, accountId),
                    sql`(select count(*) from ${passkeys} where ${passkeys.accountId} = ${accountId}) > 1`,
                  ),
                ),
              db.insert(securityEvents).select(
                db
                  .select({
                    id: bound(genId("sev_"), securityEvents.id),
                    accountId: bound(accountId, securityEvents.accountId),
                    kind: bound("passkey_delete", securityEvents.kind),
                    createdAt: bound(nowSec, securityEvents.createdAt),
                    ipHash: bound(
                      eventMeta?.ip ? hashIp(eventMeta.ip) : null,
                      securityEvents.ipHash,
                    ),
                    uaLabel: bound(eventMeta?.uaLabel ?? null, securityEvents.uaLabel),
                  })
                  .from(accounts)
                  .where(
                    and(
                      eq(accounts.id, accountId),
                      notExists(
                        db
                          .select({ one: sql`1` })
                          .from(passkeys)
                          .where(eq(passkeys.id, passkeyId)),
                      ),
                    ),
                  ),
              ),
            ]),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const stillThere = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ id: passkeys.id })
              .from(passkeys)
              .where(eq(passkeys.id, passkeyId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        if (stillThere.length > 0) {
          return yield* Effect.fail(
            new AuthError({ message: "Enroll another passkey before removing this one" }),
          );
        }
      }

      if (!txResult.ok) {
        if (txResult.reason === "not_found") {
          return yield* Effect.fail(new AuthError({ message: "Passkey not found" }));
        }
        return yield* Effect.fail(
          new AuthError({
            message: "Enroll another passkey before removing this one",
          }),
        );
      }

      metricSecurityEventRecorded("passkey_delete");

      yield* invalidateOtherAccountSessions(accountId, currentSessionHash, "passkey_delete");

      yield* forkBackground(
        notifyPasskeyDeletedByAccountId(accountId).pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      return { remaining: txResult.remaining };
    }).pipe(withPasskeyOp("delete"));

  return {
    listPasskeys,
    renamePasskey,
    deletePasskey,
  };
}
