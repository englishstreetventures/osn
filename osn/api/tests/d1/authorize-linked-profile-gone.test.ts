import { afterAll, beforeAll, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { accounts, oauthClients, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { fromEpochSeconds, toDbDate } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { createAuthContext } from "../../src/services/auth/context";
import { createOidcModule } from "../../src/services/auth/oidc";
import { createProfilesModule } from "../../src/services/auth/profiles";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { holdQueries } from "../helpers/held-query";

setDefaultTimeout(30_000);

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

it("an app linked to a profile deleted before its code is written gets one for the main profile, on D1", async () => {
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await d1.prepare(stmt).run();
  }
  const db = createD1Db(d1);
  const held = holdQueries(db);
  const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(Layer.succeed(Db, { db: held.db }))));
  const config = await makeTestAuthConfig();
  const oidc = createOidcModule(createAuthContext(config), createProfilesModule());
  const profiles = createProfileService(createAuthService(config), {
    aiExpected: false,
    supportExpected: false,
  });

  const [accountId, main, second] = ["acc_000000000001", "usr_000000000001", "usr_000000000002"];
  const at = (seconds: number) => toDbDate(fromEpochSeconds(seconds));
  await db.insert(accounts).values({
    id: accountId!,
    email: "linked@example.com",
    passkeyUserId: crypto.randomUUID(),
    createdAt: at(1),
    updatedAt: at(1),
  });
  await db.insert(users).values(
    [main!, second!].map((id, i) => ({
      id,
      accountId: accountId!,
      handle: `linked${i}`,
      displayName: null,
      avatarUrl: null,
      isDefault: i === 0,
      createdAt: at(i + 1),
      updatedAt: at(i + 1),
    })),
  );
  await db.insert(oauthClients).values({
    id: "oc_linked",
    clientId: "cid_linked",
    name: "Linked",
    redirectUris: ["https://rp.example/cb"],
    sectorIdentifier: "rp.example",
    allowedScopes: "openid",
    isFirstParty: true,
    createdAt: 0,
  });
  await run(oidc.enableApp({ appKey: "cid_linked" }, second!, "openid"));
  const validated = await run(
    oidc.validateAuthorizeRequest({
      clientId: "cid_linked",
      redirectUri: "https://rp.example/cb",
      responseType: "code",
      scope: "openid",
      state: null,
      nonce: null,
      codeChallenge: "c".repeat(43),
      codeChallengeMethod: "S256",
      prompt: null,
      maxAge: null,
    }),
  );
  if (validated.kind === "error") throw new Error(validated.description);

  const code = held.hold(/^insert into "oauth_authorization_codes"/);
  const authorizing = run(
    oidc.prepareAuthorization(validated.request, validated.prompts, {
      accountId: accountId!,
      authTime: 1,
    }),
  );
  await code.reached;
  await run(profiles.deleteProfile(accountId!, second!));
  code.release();

  expect(await authorizing).toMatchObject({ kind: "code" });
  const named = async (table: string) =>
    (await d1.prepare(`SELECT profile_id FROM ${table}`).all<{ profile_id: string }>()).results.map(
      (row) => row.profile_id,
    );
  expect(await named("oauth_authorization_codes")).toEqual([main!]);
  expect(await named("profile_apps")).toEqual([main!]);
});
