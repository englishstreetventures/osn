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
      const accessToken = yield* issueAccessToken(
        profile.id,
        profile.email,
        profile.handle,
        profile.displayName,
        deriveSessionBinding(sessionHash, profile.id),
      );
      return {
        accessToken,
        expiresIn: accessTokenTtl.total("seconds"),
        profile: toPublicProfile(profile, profile.email),
      };
    }).pipe(withProfileSwitch("switch"));

  return {
    listAccountProfiles,
    switchProfile,
  };
}
