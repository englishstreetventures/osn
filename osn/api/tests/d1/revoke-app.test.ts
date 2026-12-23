import { afterAll, beforeAll, expect, it, setDefaultTimeout } from "bun:test";
import { createHash } from "node:crypto";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { accounts, oauthClients, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { fromEpochSeconds, toDbDate } from "../../src/lib/clock";
import { createAuthContext } from "../../src/services/auth/context";
import { createOidcModule } from "../../src/services/auth/oidc";
import { createProfilesModule } from "../../src/services/auth/profiles";
import { makeTestAuthConfig } from "../helpers/auth-config";

setDefaultTimeout(30_000);

const REDIRECT_URI = "https://rp.example/cb";
const VERIFIER = "revoke-app-verifier-0123456789abcdefghijklmnopqrstuv";

let mf: Miniflare;

beforeAll(() => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
});

afterAll(async () => {
  await mf?.dispose();
});

it("a sign-in's code is spent for its claims, and a revoke answers by what it turned off, on D1", async () => {
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await d1.prepare(stmt).run();
  }
  const db = createD1Db(d1);
  const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(Layer.succeed(Db, { db }))));
  const oidc = createOidcModule(
    createAuthContext(await makeTestAuthConfig()),
    createProfilesModule(),
  );

  const at = toDbDate(fromEpochSeconds(1));
  const [owner, stranger] = [1, 2].map((n) => ({
    accountId: `acc_00000000000${n}`,
    profileId: `usr_00000000000${n}`,
    email: `person${n}@example.com`,
  }));
  for (const { accountId, profileId, email } of [owner!, stranger!]) {
    // oxlint-disable-next-line no-await-in-loop -- the profile references the account
    await db.insert(accounts).values({
      id: accountId,
      email,
      passkeyUserId: crypto.randomUUID(),
      createdAt: at,
      updatedAt: at,
    });
    // oxlint-disable-next-line no-await-in-loop -- after its account
    await db.insert(users).values({
      id: profileId,
      accountId,
      handle: profileId,
      displayName: null,
      avatarUrl: null,
      isDefault: true,
      createdAt: at,
      updatedAt: at,
    });
  }
  await db.insert(oauthClients).values({
    id: "oc_app",
    clientId: "cid_app",
    name: "App",
    redirectUris: [REDIRECT_URI],
    sectorIdentifier: "rp.example",
    allowedScopes: "openid email",
    isFirstParty: true,
    app: "pulse",
    createdAt: 0,
  });

  const authorize = async (scope: string): Promise<string> => {
    const validated = await run(
      oidc.validateAuthorizeRequest({
        clientId: "cid_app",
        redirectUri: REDIRECT_URI,
        responseType: "code",
        scope,
        state: null,
        nonce: null,
        codeChallenge: createHash("sha256").update(VERIFIER).digest("base64url"),
        codeChallengeMethod: "S256",
        prompt: null,
        maxAge: null,
      }),
    );
    if (validated.kind === "error") throw new Error(validated.description);
    const session = { accountId: owner!.accountId, authTime: 1 };
    const outcome = await run(
      oidc.prepareAuthorization(validated.request, validated.prompts, session),
    );
    if (outcome.kind !== "code") throw new Error(outcome.kind);
    return outcome.code;
  };
  const revokeAs = (accountId: string) =>
    run(oidc.disableApp(accountId, "cid_app", owner!.profileId));
  const held = async () => ({
    apps: (
      await d1
        .prepare('SELECT app, scope, disabled_at IS NULL AS "on" FROM profile_apps')
        .all<{ app: string; scope: string; on: number }>()
    ).results,
    codes: (await d1.prepare("SELECT id FROM oauth_authorization_codes").all<{ id: string }>())
      .results.length,
  });

  await authorize("openid");
  const wider = await authorize("openid email");
  expect(await held()).toEqual({
    apps: [{ app: "pulse", scope: "openid email", on: 1 }],
    codes: 2,
  });
  const { response } = await run(
    oidc.exchangeAuthorizationCode({
      clientId: "cid_app",
      clientSecret: null,
      code: wider,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    }),
  );
  const claims: unknown = JSON.parse(
    Buffer.from(response.id_token.split(".")[1]!, "base64url").toString("utf8"),
  );
  expect(claims).toMatchObject({ osn_profile_id: owner!.profileId, email: owner!.email });

  expect(await revokeAs(stranger!.accountId)).toEqual({ revoked: false });
  expect(await held()).toEqual({
    apps: [{ app: "pulse", scope: "openid email", on: 1 }],
    codes: 1,
  });

  expect(await revokeAs(owner!.accountId)).toEqual({ revoked: true });
  expect(await held()).toEqual({
    apps: [{ app: "pulse", scope: "openid email", on: 0 }],
    codes: 0,
  });

  expect(await revokeAs(owner!.accountId)).toEqual({ revoked: false });
});
