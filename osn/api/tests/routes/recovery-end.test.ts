/**
 * `POST /login/recovery/end`: a restricted session ended by its own access
 * token. It verifies the bearer on the `osn-recovery` audience, finds the
 * session its `osn_sid` names (live, or rotated past by a renewal), deletes
 * the restricted sessions of that family and nothing else, clears the cookie
 * only when the cookie names that family, and answers 204 whatever it found.
 *
 * Every case reads the rows and the cookie after the call, since a 204 is also
 * what a call that did nothing answers.
 */

import { sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer, Logger } from "effect";
import { SignJWT, decodeJwt } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSessionCookies } from "../../src/lib/cookie-session";
import * as metrics from "../../src/metrics";
import { createAuthService } from "../../src/services/auth";
import { hashSessionToken } from "../../src/services/auth/helpers";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey } from "../helpers/passkey-row";
import { createAuthRoutes } from "../helpers/routes";

/** The route factories' default: no TLS locally, so no `__Host-` prefix. */
const COOKIE_CONFIG = { secure: false } as const;

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

/** The `Cookie` header a route's `Set-Cookie` for `refreshToken` produces. */
const cookieFor = (refreshToken: string): string =>
  buildSessionCookies(refreshToken, COOKIE_CONFIG)
    .map((c) => c.split(";")[0])
    .join("; ");

function harness(
  dbOverride?: (db: ReturnType<typeof createTestLayerWithSqlite>["db"]) => object,
  loggerLayer?: Layer.Layer<never>,
) {
  const base = createTestLayerWithSqlite();
  const db = dbOverride ? dbOverride(base.db) : base.db;
  const layer = Layer.merge(Layer.succeed(Db, { db } as never), base.email.layer);
  const auth = createAuthService(config);
  // A fresh in-memory limiter bundle per harness, so each case has its own window.
  const app = createAuthRoutes(config, layer, loggerLayer);
  const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

  /** An account with a passkey, so its ordinary sessions renew. */
  const account = (email: string, handle: string) => run(registerWithPasskey(auth, email, handle));

  const recoverySession = (user: Awaited<ReturnType<typeof account>>) =>
    run(
      auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      ),
    );

  const ordinarySession = (user: Awaited<ReturnType<typeof account>>) =>
    run(auth.issueTokens(user.id, user.accountId, user.email, user.handle, user.displayName));

  const end = (headers: Record<string, string>) =>
    app.handle(
      new Request("http://localhost/login/recovery/end", {
        method: "POST",
        headers,
      }),
    );

  /** The status `POST /token` answers for the cookie holding `refreshToken`. */
  const refreshStatus = async (refreshToken: string) =>
    (
      await app.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: cookieFor(refreshToken) },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      )
    ).status;

  const rowsOf = (accountId: string) =>
    base.db
      .select({
        id: sessions.id,
        familyId: sessions.familyId,
        restrictedUntil: sessions.restrictedUntil,
      })
      .from(sessions)
      .where(eq(sessions.accountId, accountId));

  return {
    ...base,
    auth,
    app,
    run,
    account,
    recoverySession,
    ordinarySession,
    end,
    refreshStatus,
    rowsOf,
  };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/**
 * Marks every session of `accountId` restricted, as no writer marks an
 * ordinary one: a token on another audience then names a restricted row, and
 * only the route's audience check keeps it from ending that row.
 */
function markAllRestricted(h: ReturnType<typeof harness>, accountId: string) {
  h.sqlite.run(
    "UPDATE sessions SET restricted_until = expires_at, restricted_amr = 'otp' WHERE account_id = ?",
    [accountId],
  );
}

describe("POST /login/recovery/end", () => {
  let h: ReturnType<typeof harness>;

  beforeEach(() => {
    h = harness();
  });

  it("ends the token's restricted session, refuses its refresh, and clears the cookie that named it", async () => {
    const user = await h.account("end1@example.com", "endone");
    const restricted = await h.recoverySession(user);
    expect(await h.rowsOf(user.accountId)).toHaveLength(1);
    const counted = vi.spyOn(metrics, "metricRecoverySessionEnd");

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });
    // Every answer is 204: the counter is what tells an end from a no-op.
    expect(counted.mock.calls).toEqual([["ended"]]);
    counted.mockRestore();

    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(await h.rowsOf(user.accountId)).toEqual([]);
    expect(await h.refreshStatus(restricted.refreshToken)).toBe(400);
    const cleared = res.headers.getSetCookie();
    expect(cleared).toHaveLength(2);
    expect(cleared.some((c) => c.startsWith("osn_session=;") && c.includes("Max-Age=0"))).toBe(
      true,
    );
    expect(cleared.some((c) => c.startsWith("osn_has_session=;") && c.includes("Max-Age=0"))).toBe(
      true,
    );
  });

  it("answers an ordinary token 204 and changes nothing", async () => {
    const user = await h.account("end2@example.com", "endtwo");
    const ordinary = await h.ordinarySession(user);
    const restricted = await h.recoverySession(user);
    // Every row marked restricted, the ordinary token's own included, so the
    // token's audience is all that stands between it and a delete.
    markAllRestricted(h, user.accountId);
    const before = await h.rowsOf(user.accountId);

    const res = await h.end({
      ...bearer(ordinary.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toEqual(before);
  });

  it("leaves another family's cookie of the same account, and its session, alone", async () => {
    const user = await h.account("end3@example.com", "endthree");
    const restricted = await h.recoverySession(user);
    const other = await h.ordinarySession(user);

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(other.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    const left = await h.rowsOf(user.accountId);
    expect(left).toHaveLength(1);
    expect(left[0]!.restrictedUntil).toBeNull();
    expect(await h.refreshStatus(other.refreshToken)).toBe(200);
  });

  it("leaves another account's cookie, and its session, alone", async () => {
    const user = await h.account("end3b@example.com", "endthreeb");
    const someoneElse = await h.account("end3c@example.com", "endthreec");
    const restricted = await h.recoverySession(user);
    const theirs = await h.ordinarySession(someoneElse);

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(theirs.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toEqual([]);
    expect(await h.rowsOf(someoneElse.accountId)).toHaveLength(1);
    expect(await h.refreshStatus(theirs.refreshToken)).toBe(200);
  });

  it("answers a dead token 204 and changes nothing", async () => {
    const user = await h.account("end4@example.com", "endfour");
    const restricted = await h.recoverySession(user);
    const cookie = cookieFor(restricted.refreshToken);

    // Past its `exp` by more than the verifier's 30 s of skew.
    const claims = decodeJwt(restricted.accessToken);
    const now = Math.floor(Date.now() / 1000);
    const expired = await new SignJWT({ ...claims })
      .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
      .setIssuedAt(now - 600)
      .setExpirationTime(now - 120)
      .sign(config.jwtPrivateKey);
    // Signed by a key this issuer does not hold, binding and all.
    const stranger = createAuthService(await makeTestAuthConfig());
    const forged = await h.run(
      stranger.issueRecoverySession(user.id, user.accountId, user.email, user.handle, null, "otp"),
    );
    const ids = async () => (await h.rowsOf(user.accountId)).map((row) => row.id).toSorted();
    const before = await ids();
    expect(before).toHaveLength(2);

    for (const token of [expired, forged.accessToken, "not-a-jwt"]) {
      // oxlint-disable-next-line no-await-in-loop -- each call reads the rows the last left
      const res = await h.end({ ...bearer(token), cookie });
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(await ids()).toEqual(before);

    // A session already ended: the second call finds nothing.
    await h.end({ ...bearer(restricted.accessToken), cookie });
    const again = await h.end({ ...bearer(restricted.accessToken), cookie });
    expect(again.status).toBe(204);
    expect(again.headers.getSetCookie()).toEqual([]);
  });

  it("ends the family of a token a renewal has rotated past, and clears the renewed cookie", async () => {
    const user = await h.account("end5@example.com", "endfive");
    const restricted = await h.recoverySession(user);
    const renewed = await h.run(h.auth.refreshTokens(restricted.refreshToken));
    expect(await h.rowsOf(user.accountId)).toHaveLength(1);

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(renewed.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(await h.rowsOf(user.accountId)).toEqual([]);
    expect(res.headers.getSetCookie()).toHaveLength(2);
    expect(await h.refreshStatus(renewed.refreshToken)).toBe(400);
  });

  it("ends only the token's own family when the account holds another restricted session", async () => {
    const user = await h.account("end9@example.com", "endnine");
    const mine = await h.recoverySession(user);
    // A second recovery in another browser, still held there.
    const theirs = await h.recoverySession(user);

    const res = await h.end({ ...bearer(mine.accessToken), cookie: cookieFor(mine.refreshToken) });

    expect(res.status).toBe(204);
    const left = await h.rowsOf(user.accountId);
    expect(left.map((row) => row.id)).toEqual([hashSessionToken(theirs.refreshToken)]);
    expect(left[0]!.restrictedUntil).not.toBeNull();
    expect(await h.refreshStatus(theirs.refreshToken)).toBe(200);
  });

  it("leaves a session a passkey has lifted, and its cookie, alone", async () => {
    const user = await h.account("end6@example.com", "endsix");
    const restricted = await h.recoverySession(user);
    // The lift `completePasskeyRegistration` runs; the tab still holds the
    // `osn-recovery` token it was given.
    h.sqlite.run(
      "UPDATE sessions SET restricted_until = NULL, restricted_amr = NULL, expires_at = expires_at + 86400 WHERE account_id = ?",
      [user.accountId],
    );
    const counted = vi.spyOn(metrics, "metricRecoverySessionEnd");

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });
    expect(counted.mock.calls).toEqual([["none"]]);
    counted.mockRestore();

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toHaveLength(1);
    expect(await h.refreshStatus(restricted.refreshToken)).toBe(200);
  });

  it("deletes no session a passkey lifts between the reads and the delete", async () => {
    let held!: ReturnType<typeof holdQueries>;
    h = harness((db) => {
      held = holdQueries(db);
      return held.db;
    });
    const user = await h.account("end6b@example.com", "endsixb");
    const restricted = await h.recoverySession(user);
    const hold = held.hold(/^delete from "sessions"/);

    const pending = h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });
    await hold.reached;
    h.sqlite.run(
      "UPDATE sessions SET restricted_until = NULL, restricted_amr = NULL, expires_at = expires_at + 86400 WHERE account_id = ?",
      [user.accountId],
    );
    hold.release();
    const res = await pending;

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    const left = await h.rowsOf(user.accountId);
    expect(left).toHaveLength(1);
    expect(left[0]!.restrictedUntil).toBeNull();
  });

  it("ends the session when no cookie rides along, and sets none", async () => {
    const user = await h.account("end7@example.com", "endseven");
    const restricted = await h.recoverySession(user);

    const res = await h.end(bearer(restricted.accessToken));

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toEqual([]);
  });

  it("ends the recovery session of an account whose deletion is pending", async () => {
    const user = await h.account("end8@example.com", "endeight");
    h.sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [
      Math.floor(Date.now() / 1000),
      user.accountId,
    ]);
    const restricted = await h.recoverySession(user);

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(await h.rowsOf(user.accountId)).toEqual([]);
    expect(res.headers.getSetCookie()).toHaveLength(2);
  });

  it("answers a pending-deletion token 204 and changes nothing", async () => {
    const user = await h.account("end12@example.com", "endtwelve");
    h.sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [
      Math.floor(Date.now() / 1000),
      user.accountId,
    ]);
    const pending = await h.ordinarySession(user);
    expect(decodeJwt(pending.accessToken).aud).toBe("osn-pending-deletion");
    const restricted = await h.recoverySession(user);
    markAllRestricted(h, user.accountId);
    const before = await h.rowsOf(user.accountId);

    const res = await h.end({
      ...bearer(pending.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toEqual(before);
  });

  it("answers no Authorization, or one that is not a bearer, 204 and changes nothing", async () => {
    const user = await h.account("end11@example.com", "endeleven");
    const restricted = await h.recoverySession(user);
    const before = await h.rowsOf(user.accountId);
    const cookie = cookieFor(restricted.refreshToken);

    const calls: Record<string, string>[] = [
      { cookie },
      { cookie, authorization: `Basic ${restricted.accessToken}` },
    ];
    for (const headers of calls) {
      // oxlint-disable-next-line no-await-in-loop -- each call reads the rows the last left
      const res = await h.end(headers);
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(await h.rowsOf(user.accountId)).toEqual(before);
  });

  it("answers 204 and clears nothing when the database fails, and logs no session hash", async () => {
    const lines: string[] = [];
    h = harness(
      undefined,
      Logger.layer([
        Logger.map(Logger.formatStructured, (line) => {
          lines.push(JSON.stringify(line));
        }),
      ]),
    );
    const user = await h.account("end10@example.com", "endten");
    const restricted = await h.recoverySession(user);
    h.sqlite.run("DROP TABLE rotated_sessions");

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await h.rowsOf(user.accountId)).toHaveLength(1);
    const logged = lines.join("\n");
    expect(logged).toContain("auth.session operation failed");
    expect(logged).toContain("end_recovery");
    // The statement's parameters carry the session hash; no line repeats it,
    // nor the database's own error text.
    expect(logged).not.toContain(hashSessionToken(restricted.refreshToken));
    expect(logged).not.toContain(restricted.refreshToken);
    expect(logged).not.toContain("no such table");
  });

  it("refuses an eleventh unverified call a minute from one address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      // oxlint-disable-next-line no-await-in-loop -- a window counts hits in order
      statuses.push((await h.end(bearer("not-a-jwt"))).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 204)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("ends a verified token's session though strangers at its address spent the address's budget", async () => {
    const user = await h.account("end13@example.com", "endthirteen");
    const restricted = await h.recoverySession(user);
    for (let i = 0; i < 10; i++) {
      // oxlint-disable-next-line no-await-in-loop -- a window counts hits in order
      await h.end(bearer("not-a-jwt"));
    }
    expect((await h.end(bearer("not-a-jwt"))).status).toBe(429);

    const res = await h.end({
      ...bearer(restricted.accessToken),
      cookie: cookieFor(restricted.refreshToken),
    });

    expect(res.status).toBe(204);
    expect(await h.rowsOf(user.accountId)).toEqual([]);
  });

  it("refuses an eleventh call a minute with one verified token", async () => {
    const user = await h.account("end14@example.com", "endfourteen");
    const restricted = await h.recoverySession(user);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      // oxlint-disable-next-line no-await-in-loop -- a window counts hits in order
      statuses.push((await h.end(bearer(restricted.accessToken))).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 204)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
