/**
 * Profile switching (P2 — multi-account): list an account's profiles and
 * mint a profile-scoped access token, per-account rate capped.
 */

import { accounts, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { withProfileSwitch } from "../../metrics";
import type { AuthContext } from "./context";
import { AuthError, DatabaseError } from "./errors";
import { deriveSessionBinding } from "./helpers";
import type { ProfilesModule } from "./profiles";
import type { TokensModule } from "./tokens";
import type { PublicProfile } from "./types";
import { toPublicProfile } from "./types";

export function createProfileSwitchModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
) {
  const { accessTokenTtl, profileSwitchCap } = ctx;
  const { findProfileById } = profiles;
  const { issueAccessToken } = tokens;

  /**
   * Lists all profiles belonging to the given account, with the most it may
   * hold (`accounts.maxProfiles`, the cap `createProfile` enforces) — accountId
   * is never exposed in the response.
   */
  const listAccountProfiles = (
    accountId: string,
  ): Effect.Effect<
    { profiles: PublicProfile[]; maxProfiles: number },
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(users.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (rows.length === 0) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }
      const { email, maxProfiles } = rows[0]!.account;
      return {
        profiles: rows.map((r) => toPublicProfile(r.profile, email)),
        maxProfiles,
      };
    }).pipe(withProfileSwitch("list"));

  /**
   * Switches to a different profile under the same account. Confirms the
   * target profile belongs to the given account, then issues a new access
   * token scoped to that profile and bound to `sessionHash`: the caller's
   * live, ordinary session, which the route resolves through
   * `resolveLiveOrdinarySession` before it calls this. Every token it mints
   * is bound to a session.
   */
  const switchProfile = (
    accountId: string,
    targetProfileId: string,
    sessionHash: string,
  ): Effect.Effect<
    { accessToken: string; expiresIn: number; profile: PublicProfile },
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      // Per-account rate limit: bounds damage from a stolen token. It is routed
      // through the rate-limiter family so the window is shared across
      // pods. `check` returns false once the cap is exceeded.
      const switchAllowed = yield* Effect.promise(() => profileSwitchCap.check(accountId));
      if (!switchAllowed) {
        return yield* Effect.fail(new AuthError({ message: "Too many profile switches" }));
      }
      const profile = yield* findProfileById(targetProfileId);
      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }
      if (profile.accountId !== accountId) {
        return yield* Effect.fail(
          new AuthError({ message: "Profile does not belong to this account" }),
        );
      }
      // The session is account-scoped and unchanged, but its binding is
      // per-profile: re-derive it for the profile being switched to. Issue
      // only a new access token; the session token is unchanged.
      const accessToken = yield* issueAccessToken(
        profile.id,
        profile.email,
        profile.handle,
        profile.displayName,
        deriveSessionBinding(sessionHash, profile.id),
      );
      return {
        accessToken,
        expiresIn: accessTokenTtl,
        profile: toPublicProfile(profile, profile.email),
      };
    }).pipe(withProfileSwitch("switch"));

  return {
    listAccountProfiles,
    switchProfile,
  };
}
