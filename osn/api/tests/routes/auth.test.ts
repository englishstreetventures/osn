import { accounts, passkeys, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { makeLogEmailLive, type RecordedEmail } from "@shared/email";
import type { StepUpPurpose } from "@shared/observability/metrics";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { SignJWT } from "jose";
import { describe, it, expect, beforeEach, beforeAll } from "vitest";

import {
  createAuthRoutes as createAuthRoutesRaw,
  createDefaultAuthRateLimiters,
} from "../../src/routes/auth";
import { AUTH_RATE_LIMITS } from "../../src/routes/auth/limiters";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settledHandle } from "../helpers/background";
import { createTestLayer } from "../helpers/db";
import { beginRecoveryThroughRoutes, recoveryStatusThroughRoutes } from "../helpers/recovery-link";
// Route factory wrapped to trust XFF + default a loopback IP under
// `app.handle(...)`. See `../helpers/routes` for the rationale.
import {
  beginThroughRoutes,
  confirmThroughRoutes,
  latestLinkTo,
  registeredResponse,
  registerThroughRoutes,
} from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";
import {
  beginEmailChangeThroughRoutes,
  completeEmailChangeThroughRoutes,
  emailChangeStatusThroughRoutes,
  linkForRequest,
  stepUpThroughRoutes,
} from "../helpers/step-up-link";
import { mintStepUpToken } from "../helpers/step-up-session";

/** Builds a `LogEmailLive` + merged test layer and the mails it recorded. */
function buildEmailCapture(baseLayer: ReturnType<typeof createTestLayer>) {
  const rec = makeLogEmailLive();
  return {
    layer: Layer.merge(baseLayer, rec.layer),
    /** Every mail sent, for reading a sign-up link back. */
    recorded: () => rec.recorded(),
  };
}

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

/**
 * A sign-up through the routes with its first passkey added, read the way the
 * completing status answer is read: its body, with the ordinary session the
 * passkey earns in place of the restricted one the answer carried, and that
 * session's `Set-Cookie` lines. For the tests that use the session rather than
 * test the answer.
 */
async function signedUp(
  app: ReturnType<typeof createAuthRoutes>,
  recorded: () => readonly RecordedEmail[],
  email: string,
  handle: string,
  options?: { displayName?: string },
) {
  const done = await registerThroughRoutes(app, recorded, email, handle, options);
  return {
    status: 201,
    json: async () => ({
      ...done.body,
      session: { ...done.body.session, access_token: done.accessToken },
    }),
    headers: {
      get: (name: string) => (name === "set-cookie" ? done.cookies.join(", ") : null),
      getSetCookie: () => done.cookies,
    },
  };
}

/** Drive the whole sign-up through the emailed link and return an access token. */
async function registerAndGetAccessToken(
  freshApp: ReturnType<typeof createAuthRoutes>,
  captured: { recorded: () => readonly RecordedEmail[] },
  email: string,
  handle: string,
): Promise<string> {
  const { accessToken } = await registerThroughRoutes(freshApp, captured.recorded, email, handle);
  return accessToken;
}

// Step-up `jti`s are single-use, so each ack call needs its own token.
async function mintStepUp(
  freshApp: ReturnType<typeof createAuthRoutes>,
  accessToken: string,
  recorded: () => readonly RecordedEmail[],
  /** Binds the token to one gate — required by `/recovery/generate`. */
  purpose: StepUpPurpose,
): Promise<string> {
  return stepUpThroughRoutes(freshApp, accessToken, recorded, purpose);
}

describe("auth routes", () => {
  let app: ReturnType<typeof createAuthRoutes>;
  let layer: ReturnType<typeof createTestLayer>;

  beforeEach(() => {
    layer = createTestLayer();
    app = createAuthRoutes(config, layer);
  });

  // -------------------------------------------------------------------------
  // Registration
  //
  // No route makes an account without a confirmed address: sign-up proves the
  // address with an emailed link (begin, confirm, status), and
  // `registerProfile` is a test seeder only.
  // -------------------------------------------------------------------------
  describe("POST /register", () => {
    it("answers 404: no route makes an account without a confirmed address", async () => {
      const res = await app.handle(
        new Request("http://localhost/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "alice@example.com",
            handle: "alice",
            displayName: "Alice",
          }),
        }),
      );
      expect(res.status).toBe(404);
    });
  });

  // -------------------------------------------------------------------------
  // Sign-up through the emailed link: what the route layer adds. The link's
  // refusals are in registration-link.test.ts.
  // -------------------------------------------------------------------------
  describe("sign-up routes", () => {
    it("the completing status poll sets the session cookie and keeps the refresh token out of the body", async () => {
      const capture = buildEmailCapture(layer);
      const verifiedApp = createAuthRoutes(config, capture.layer);

      const completeRes = await registeredResponse(
        verifiedApp,
        capture.recorded,
        "verify-me@example.com",
        "verifyme",
        { displayName: "Verify Me" },
      );
      expect(completeRes.status).toBe(201);
      const json = (await completeRes.json()) as {
        profileId: string;
        handle: string;
        email: string;
        session: {
          access_token: string;
          refresh_token?: string;
          token_type: string;
          expires_in: number;
        };
      };
      expect(json.profileId).toMatch(/^usr_/);
      expect(json.handle).toBe("verifyme");
      expect(json.email).toBe("verify-me@example.com");
      expect(json.session.access_token.length).toBeGreaterThan(0);
      // refresh_token is carried in the HttpOnly cookie, not the response body
      expect(json.session.refresh_token).toBeUndefined();
      expect(json.session.token_type).toBe("Bearer");
      expect(json.session.expires_in).toBeGreaterThan(0);
      expect(completeRes.headers.get("set-cookie")).toContain("osn_session=");
      expect(completeRes.headers.get("set-cookie")).toContain("HttpOnly");
      expect("enrollment_token" in json).toBe(false);
    });

    it("rejects begin for an invalid handle format", async () => {
      const res = await settledHandle(
        app,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "ok@example.com",
            handle: "Bad Handle!",
            birthdate: "1990-01-01",
          }),
        }),
      );
      expect(res.status).toBe(400);
    });

    it("rejects an under-13 birthdate with 422 and a generic message", async () => {
      const capture = buildEmailCapture(layer);
      const gatedApp = createAuthRoutes(config, capture.layer);
      const twelveYearsAgo = new Date();
      twelveYearsAgo.setUTCFullYear(twelveYearsAgo.getUTCFullYear() - 12);
      const res = await settledHandle(
        gatedApp,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "kid@example.com",
            handle: "kiduser",
            birthdate: twelveYearsAgo.toISOString().slice(0, 10),
          }),
        }),
      );
      expect(res.status).toBe(422);
      const json = (await res.json()) as { error: string; message?: string };
      expect(json.error).toBe("age_restricted");
      expect(json.message).toBe("You must be 13 or older to create an account");
      // Nothing was mailed to the under-13 registrant.
      expect(capture.recorded()).toEqual([]);
    });

    it("rejects a malformed birthdate with 400 (not 422) on the wire", async () => {
      const res = await settledHandle(
        app,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "baddob-route@example.com",
            handle: "baddobroute",
            birthdate: "2021-02-30", // not a real calendar date
          }),
        }),
      );
      // Format failure is a ValidationError → 400, distinct from the under-13 422.
      expect(res.status).toBe(400);
    });

    it("refuses a display name over 100 characters with 422 and mails nothing", async () => {
      const capture = buildEmailCapture(layer);
      const gatedApp = createAuthRoutes(config, capture.layer);
      const res = await settledHandle(
        gatedApp,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "longname@example.com",
            handle: "longname",
            birthdate: "1990-01-01",
            displayName: "n".repeat(101),
          }),
        }),
      );
      expect(res.status).toBe(422);
      expect(capture.recorded()).toEqual([]);
    });

    it("refuses a display name holding a right-to-left override with 400 and mails nothing", async () => {
      const capture = buildEmailCapture(layer);
      const gatedApp = createAuthRoutes(config, capture.layer);
      const res = await settledHandle(
        gatedApp,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "override@example.com",
            handle: "overridename",
            birthdate: "1990-01-01",
            displayName: "\u202Enimda",
          }),
        }),
      );
      expect(res.status).toBe(400);
      expect(capture.recorded()).toEqual([]);
    });

    it("stores the display name trimmed, and none for a name of spaces", async () => {
      const capture = buildEmailCapture(layer);
      const signUpApp = createAuthRoutes(config, capture.layer);
      const auth = createAuthService(config);
      const nameOf = async (email: string, handle: string, displayName: string) => {
        const res = await registeredResponse(signUpApp, capture.recorded, email, handle, {
          displayName,
        });
        expect(res.status).toBe(201);
        const { profileId } = (await res.json()) as { profileId: string };
        const profile = await Effect.runPromise(
          auth.findProfileById(profileId).pipe(Effect.provide(capture.layer)),
        );
        return profile?.displayName;
      };
      expect(await nameOf("padded@example.com", "paddedname", "  Ada  ")).toBe("Ada");
      expect(await nameOf("blank@example.com", "blankname", "   ")).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Reserved handles via /handle/:handle
  // -------------------------------------------------------------------------
  describe("GET /handle/:handle (reserved)", () => {
    it("returns available:false for a reserved handle", async () => {
      const res = await app.handle(new Request("http://localhost/handle/admin"));
      expect(res.status).toBe(200);
      const json = (await res.json()) as { available: boolean };
      expect(json.available).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Handle availability
  // -------------------------------------------------------------------------
  describe("GET /handle/:handle", () => {
    it("returns available:true for a free handle", async () => {
      const res = await app.handle(new Request("http://localhost/handle/freehandle"));
      expect(res.status).toBe(200);
      const json = (await res.json()) as { available: boolean };
      expect(json.available).toBe(true);
    });

    it("returns available:false for a taken handle", async () => {
      const svc = createAuthService(config);
      await Effect.runPromise(
        svc.registerProfile("eve@example.com", "eve").pipe(Effect.provide(layer)),
      );
      const res = await app.handle(new Request("http://localhost/handle/eve"));
      expect(res.status).toBe(200);
      const json = (await res.json()) as { available: boolean };
      expect(json.available).toBe(false);
    });

    it("returns 400 for invalid handle format", async () => {
      const res = await app.handle(new Request("http://localhost/handle/INVALID%21"));
      expect(res.status).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  // Token endpoint
  // -------------------------------------------------------------------------
  describe("POST /token", () => {
    it("returns 400 for unsupported grant_type", async () => {
      const res = await app.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant_type: "implicit" }),
        }),
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe("unsupported_grant_type");
    });

    // RFC 6749 §5.1 / RFC 6750 §5.3 make no-store mandatory on
    // token-endpoint responses. Set first, so even this rejection carries it.
    it("sets cache-control: no-store, including on the unsupported_grant_type rejection", async () => {
      const res = await app.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant_type: "implicit" }),
        }),
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    it("replaying a rotated-out refresh cookie within grace is rejected but keeps the family alive", async () => {
      // Route-layer integration test for reuse detection. Service-level
      // coverage already exercises the detector in isolation; this one
      // locks in the Elysia derive + cookie-reader glue so a change in cookie
      // handling or rate-limit ordering cannot silently weaken reuse detection.
      const capture = buildEmailCapture(layer);
      const verifiedApp = createAuthRoutes(config, capture.layer);

      const completeRes = await registeredResponse(
        verifiedApp,
        capture.recorded,
        "reuse-route@example.com",
        "reuseroute",
      );
      expect(completeRes.status).toBe(201);
      const originalCookie = completeRes.headers.get("set-cookie")!;
      const originalSession = originalCookie.match(/osn_session=([^;]+)/)![1]!;

      // Rotate once — the server-issued Set-Cookie carries the new token.
      const rotateRes = await verifiedApp.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `osn_session=${originalSession}`,
          },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(rotateRes.status).toBe(200);
      const rotatedCookie = rotateRes.headers.get("set-cookie")!;
      const rotatedSession = rotatedCookie.match(/osn_session=([^;]+)/)![1]!;
      expect(rotatedSession).not.toBe(originalSession);

      // Replay the original (rotated-out) cookie — the losing grant is still
      // rejected (it can't mint a token; its session is gone).
      const replayRes = await verifiedApp.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `osn_session=${originalSession}`,
          },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(replayRes.status).toBe(400);

      // But because the replay landed WITHIN the rotation grace window, it is
      // treated as a benign concurrent grant — NOT reuse — so the family is
      // preserved: the legitimate rotated cookie still works (the user is not
      // logged out). Genuine reuse OUTSIDE the grace window still revokes the
      // family (covered in the service-level auth.test.ts).
      const rotatedAfterReuse = await verifiedApp.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: `osn_session=${rotatedSession}`,
          },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(rotatedAfterReuse.status).toBe(200);
    });

    it("rejects refresh_token supplied in the body (cookie-only contract)", async () => {
      // A refresh_token outside the HttpOnly cookie fails with invalid_request,
      // whether or not it is valid.
      const capture = buildEmailCapture(layer);
      const cookieOnlyApp = createAuthRoutes(config, capture.layer);

      const completeRes = await registeredResponse(
        cookieOnlyApp,
        capture.recorded,
        "cookie-only@example.com",
        "cookieonly",
      );
      expect(completeRes.status).toBe(201);
      const cookie = completeRes.headers.get("set-cookie")!;
      const refreshToken = cookie.match(/osn_session=([^;]+)/)![1]!;

      // No cookie, token in body — must 400 with invalid_request.
      const res = await cookieOnlyApp.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant_type: "refresh_token", refresh_token: refreshToken }),
        }),
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe("invalid_request");
    });

    it("a granted rotation re-sets both the session cookie and its marker", async () => {
      const capture = buildEmailCapture(layer);
      const markerApp = createAuthRoutes(config, capture.layer);

      const completeRes = await registeredResponse(
        markerApp,
        capture.recorded,
        "marker-grant@example.com",
        "markergrant",
      );
      expect(completeRes.status).toBe(201);
      // Registration itself arms the marker alongside the session cookie.
      const registerCookies = completeRes.headers.getSetCookie();
      expect(registerCookies.some((c) => c.startsWith("osn_session="))).toBe(true);
      expect(registerCookies.some((c) => c.startsWith("osn_has_session=1"))).toBe(true);

      const session = registerCookies
        .find((c) => c.startsWith("osn_session="))!
        .match(/osn_session=([^;]+)/)![1]!;

      const rotateRes = await markerApp.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: `osn_session=${session}` },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(rotateRes.status).toBe(200);
      const rotatedCookies = rotateRes.headers.getSetCookie();
      expect(rotatedCookies.some((c) => c.startsWith("osn_session="))).toBe(true);
      expect(rotatedCookies.some((c) => c.startsWith("osn_has_session=1"))).toBe(true);
    });

    it("retracts the marker — and only the marker — when no session cookie is sent", async () => {
      const res = await app.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(res.status).toBe(400);
      const cookies = res.headers.getSetCookie();
      // Marker cleared, so a browser that keeps a stale marker stops
      // re-arming this pointless grant on every page load.
      expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
      // The session cookie is not touched: it is already absent.
      expect(cookies.some((c) => c.startsWith("osn_session="))).toBe(false);
    });

    it("retracts the marker but leaves the session cookie alone on a rejected grant", async () => {
      const res = await app.handle(
        new Request("http://localhost/token", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: "osn_session=ses_bogus" },
          body: JSON.stringify({ grant_type: "refresh_token" }),
        }),
      );
      expect(res.status).toBe(400);
      const cookies = res.headers.getSetCookie();
      expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
      // Clearing the session cookie here would harden a storage blip into a
      // permanent logout — a client holding local account state must be able
      // to retry the grant.
      expect(cookies.some((c) => c.startsWith("osn_session="))).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Direct-session login (/login/*)
  //
  // WebAuthn is the only primary login factor. An emailed link proves an
  // address and signs nobody in: its confirm never mints a session, and only
  // the sign-up's own status poll, from the tab holding the claim secret,
  // gets one; a step-up link's poll gets a step-up token, never a session.
  // Neither an OTP nor a magic-link login route may come back.
  // -------------------------------------------------------------------------
  describe("OTP / magic-link primary-login surface (absent)", () => {
    for (const path of [
      "/login/otp/begin",
      "/login/otp/complete",
      "/login/magic/begin",
      "/login/magic/verify",
    ]) {
      it(`${path} returns 404 — WebAuthn is the only primary login factor`, async () => {
        const res = await app.handle(
          new Request(`http://localhost${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier: "anyone@example.com", code: "000000" }),
          }),
        );
        expect(res.status).toBe(404);
      });
    }

    it("an emailed link's confirm verifies the address and mints no session", async () => {
      const capture = buildEmailCapture(layer);
      const linkApp = createAuthRoutes(config, capture.layer);
      const { body: begun } = await beginThroughRoutes(linkApp, {
        email: "link-only@example.com",
        handle: "linkonly",
      });
      const link = latestLinkTo(capture.recorded(), "link-only@example.com")!;

      const confirmed = await confirmThroughRoutes(
        linkApp,
        link.requestId,
        link.linkSecret,
        begun.pairingCode,
      );
      expect(confirmed.status).toBe(200);
      expect(confirmed.headers.getSetCookie()).toEqual([]);
      expect(await confirmed.json()).toEqual({ status: "confirmed" });
    });

    for (const path of ["/step-up/otp/begin", "/step-up/otp/complete", "/account/email/complete"]) {
      it(`${path} returns 404 — no emailed code exchanges for a token or a change`, async () => {
        const res = await app.handle(
          new Request(`http://localhost${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: "000000", step_up_token: "x" }),
          }),
        );
        expect(res.status).toBe(404);
      });
    }

    it("a step-up link's claim yields a token with the step-up audience", async () => {
      // The step-up link is confirmed on any device and signs nobody in; the
      // tab that began, already signed in, gets a token only gates accept.
      const capture = buildEmailCapture(layer);
      const linkApp = createAuthRoutes(config, capture.layer);
      const accessToken = await registerAndGetAccessToken(
        linkApp,
        capture,
        "link-stepup@example.com",
        "linkstepup",
      );
      const token = await stepUpThroughRoutes(
        linkApp,
        accessToken,
        capture.recorded,
        "account_export",
      );
      const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
        aud: string;
      };
      expect(claims.aud).toBe("osn-step-up");
    });

    it("/login/recovery/email/complete returns 404 — no emailed code exchanges for a session", async () => {
      const res = await app.handle(
        new Request("http://localhost/login/recovery/email/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: "anyone@example.com", code: "000000" }),
        }),
      );
      expect(res.status).toBe(404);
    });

    it("a recovery link's confirm mints no session; its claim yields only the restricted session", async () => {
      // An emailed recovery link verifies the mailbox and signs no one in: the
      // device that opens it gets nothing, and the tab that began gets a
      // session whose audience every ordinary verifier refuses.
      const capture = buildEmailCapture(layer);
      const linkApp = createAuthRoutes(config, capture.layer);
      const auth = createAuthService(config);
      await Effect.runPromise(
        auth
          .registerProfile("link-recover@example.com", "linkrecover")
          .pipe(Effect.provide(capture.layer)),
      );
      const { body: begun } = await beginRecoveryThroughRoutes(linkApp, "link-recover@example.com");
      const link = latestLinkTo(capture.recorded(), "link-recover@example.com")!;

      const confirmed = await confirmThroughRoutes(
        linkApp,
        link.requestId,
        link.linkSecret,
        begun.pairingCode,
      );
      expect(confirmed.headers.getSetCookie()).toEqual([]);
      expect(await confirmed.json()).toEqual({ status: "confirmed" });

      const claimed = await recoveryStatusThroughRoutes(
        linkApp,
        begun.requestId,
        begun.claimSecret,
      );
      expect(claimed.status).toBe(201);
      const body = (await claimed.json()) as { session: { access_token: string } };
      const aud = JSON.parse(
        Buffer.from(body.session.access_token.split(".")[1]!, "base64url").toString(),
      ) as { aud: string };
      expect(aud.aud).toBe("osn-recovery");
    });
  });

  describe("POST /login/passkey/begin", () => {
    // Begin is enumeration-safe. Unknown identifier, known-with-
    // zero-passkeys, and known-with-passkeys all return 200 with the same
    // envelope shape `{ options: { …, allowCredentials: [...] } }`. An
    // attacker cannot probe the handle / email namespace through this
    // endpoint. (A subsequent /login/passkey/complete on the synthetic
    // branches fails at the challenge-lookup guard, indistinguishable
    // from a legitimate timeout.)
    it("returns 200 with synthetic options for an unknown identifier", async () => {
      const res = await app.handle(
        new Request("http://localhost/login/passkey/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: "nobody@example.com" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        options: { allowCredentials: { id: string }[]; userVerification: string };
      };
      expect(body.options.allowCredentials).toHaveLength(1);
      expect(body.options.userVerification).toBe("required");
    });

    it("returns 200 with synthetic options when the account has no passkey", async () => {
      const svc = createAuthService(config);
      await Effect.runPromise(
        svc.registerProfile("pk-begin@example.com", "pkbegin").pipe(Effect.provide(layer)),
      );
      const res = await app.handle(
        new Request("http://localhost/login/passkey/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: "pk-begin@example.com" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        options: { allowCredentials: { id: string }[] };
      };
      expect(body.options.allowCredentials).toHaveLength(1);
    });
  });

  describe("POST /login/passkey/complete", () => {
    it("returns 400 when no login challenge has been issued", async () => {
      // Call /login/passkey/complete without a preceding /login/passkey/begin —
      // the service's in-memory challenge guard rejects before any DB work.
      const res = await app.handle(
        new Request("http://localhost/login/passkey/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: "nobody@example.com",
            assertion: { id: "fake", rawId: "fake", response: {}, type: "public-key" },
          }),
        }),
      );
      expect(res.status).toBe(400);
    });

    it("returns 400 for a malformed assertion", async () => {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("pk-complete@example.com", "pkcomplete").pipe(Effect.provide(layer)),
      );
      const credentialId = "pk-complete-credential";
      await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.promise(() =>
            db.insert(passkeys).values({
              id: "pk_0123456789ab",
              accountId: profile.accountId,
              credentialId,
              publicKey: "AAAA",
              counter: 0,
              createdAt: new Date(),
            }),
          );
        }).pipe(Effect.provide(layer)),
      );
      // A real begin parks the account's challenge, so the complete below
      // gets past the challenge lookup and the credential lookup, and the
      // assertion itself is what is refused.
      const begun = await app.handle(
        new Request("http://localhost/login/passkey/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: "pk-complete@example.com" }),
        }),
      );
      expect(begun.status).toBe(200);
      const options = (await begun.json()) as { options: { allowCredentials: { id: string }[] } };
      expect(options.options.allowCredentials.map((c) => c.id)).toEqual([credentialId]);

      const res = await app.handle(
        new Request("http://localhost/login/passkey/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: "pk-complete@example.com",
            assertion: { id: credentialId, rawId: credentialId, response: {}, type: "public-key" },
          }),
        }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
      expect(res.headers.getSetCookie()).toEqual([]);
    });

    // Identifier ⊕ challengeId — exactly one must be present.
    it("returns 400 invalid_request when both identifier and challengeId are present", async () => {
      const res = await app.handle(
        new Request("http://localhost/login/passkey/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: "whoever@example.com",
            challengeId: "00000000-0000-0000-0000-000000000000",
            assertion: { id: "x", rawId: "x", response: {}, type: "public-key" },
          }),
        }),
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error?: string };
      expect(json.error).toBe("invalid_request");
    });

    it("returns 400 invalid_request when neither identifier nor challengeId is present", async () => {
      const res = await app.handle(
        new Request("http://localhost/login/passkey/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assertion: { id: "x", rawId: "x", response: {}, type: "public-key" },
          }),
        }),
      );
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error?: string };
      expect(json.error).toBe("invalid_request");
    });
  });

  // Identifier-less (discoverable) /login/passkey/begin — emits a
  // challengeId the client must round-trip to /login/passkey/complete.
  describe("POST /login/passkey/begin (discoverable)", () => {
    it("returns { options, challengeId } with no identifier in the body", async () => {
      const res = await app.handle(
        new Request("http://localhost/login/passkey/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { options?: { challenge?: string }; challengeId?: string };
      expect(json.options?.challenge).toBeTruthy();
      expect(typeof json.challengeId).toBe("string");
      expect(json.challengeId!.length).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  // OIDC discovery
  // -------------------------------------------------------------------------
  describe("GET /.well-known/openid-configuration", () => {
    it("returns OIDC discovery document", async () => {
      const res = await app.handle(
        new Request("http://localhost/.well-known/openid-configuration"),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        issuer: string;
        authorization_endpoint: string;
        token_endpoint: string;
        grant_types_supported: string[];
        response_types_supported: string[];
        code_challenge_methods_supported: string[];
        subject_types_supported: string[];
        claims_supported: string[];
        userinfo_endpoint?: string;
      };
      expect(json.issuer).toBe("http://localhost:4000");
      expect(json.authorization_endpoint).toBe("http://localhost:4000/authorize");
      expect(json.token_endpoint).toBe("http://localhost:4000/oidc/token");
      expect(json.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
      expect(json.response_types_supported).toEqual(["code"]);
      // PKCE `plain` is never offered — a downgrade to it defeats the exchange.
      expect(json.code_challenge_methods_supported).toEqual(["S256"]);
      expect(json.subject_types_supported).toEqual(["pairwise"]);
      // Relying parties key off this list — auth_time in particular backs the
      // max_age/prompt=login behaviour and must stay advertised.
      expect(json.claims_supported).toEqual(
        expect.arrayContaining(["sub", "auth_time", "email", "email_verified"]),
      );
      // Nothing serves this, so nothing may advertise it.
      expect(json.userinfo_endpoint).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Authorization gating on /passkey/register/*
  // -------------------------------------------------------------------------
  describe("POST /passkey/register/begin (Authorization gating)", () => {
    /**
     * A `passkey_register` step-up for `accountId`: an ordinary caller enrols
     * every passkey behind one, the account's first included.
     */
    const stepUpFor = (accountId: string) =>
      Effect.runPromise(
        mintStepUpToken(createAuthService(config), accountId, "otp", "passkey_register").pipe(
          Effect.provide(layer),
        ),
      );

    /**
     * Helper: register a user, then mint an access token directly via the
     * service. The UI uses the access token the completing sign-up poll returns
     * for the same purpose — this helper covers both that path and the
     * "existing user adding another passkey" path.
     */
    async function setupProfileAndAccessToken(): Promise<{
      profileId: string;
      accountId: string;
      accessToken: string;
    }> {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("paul@example.com", "paul").pipe(Effect.provide(layer)),
      );
      const tokens = await Effect.runPromise(
        svc
          .issueTokens(
            profile.id,
            profile.accountId,
            profile.email,
            profile.handle,
            profile.displayName,
          )
          .pipe(Effect.provide(layer)),
      );
      return {
        profileId: profile.id,
        accountId: profile.accountId,
        accessToken: tokens.accessToken,
      };
    }

    it("rejects with 401 when Authorization header is present but invalid", async () => {
      const { profileId } = await setupProfileAndAccessToken();
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer not-a-real-token",
          },
          body: JSON.stringify({ profileId }),
        }),
      );
      expect(res.status).toBe(401);
    });

    // Authorization is bound to the access token's own `sub`, not to a
    // client-echoed `body.profileId`. A mismatching profileId is therefore
    // IGNORED rather than rejected: the begin still proceeds for the token's
    // own account. The companion "foreign body.profileId" test below proves a
    // profileId on another account cannot redirect the enrolment there.
    it("ignores a body.profileId that mismatches the token sub (proceeds for the token's account)", async () => {
      const { accountId, accessToken } = await setupProfileAndAccessToken();
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            profileId: "usr_someoneelse",
            step_up_token: await stepUpFor(accountId),
          }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { challenge?: string };
      expect(json.challenge).toBeTruthy();
    });

    it("accepts a valid access token whose sub matches body.profileId", async () => {
      const { profileId, accountId, accessToken } = await setupProfileAndAccessToken();
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ profileId, step_up_token: await stepUpFor(accountId) }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { challenge?: string };
      expect(json.challenge).toBeTruthy();
    });

    // The route declares a `response` schema, and Elysia DELETES any key the
    // schema doesn't declare. A ceremony stripped of `rp`, `user` or
    // `pubKeyCredParams` fails in the browser, not in a test that only looks
    // at `challenge` — so assert the whole options object survives. The
    // `credProps` extension matters most: @simplewebauthn/server injects it
    // unconditionally, the route never passes it, and nothing else here would
    // notice it vanishing.
    it("returns the full creation options, including the injected credProps extension", async () => {
      const { profileId, accountId, accessToken } = await setupProfileAndAccessToken();
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ profileId, step_up_token: await stepUpFor(accountId) }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        rp?: { name?: string; id?: string };
        user?: { id?: string; name?: string; displayName?: string };
        pubKeyCredParams?: { alg: number; type: string }[];
        authenticatorSelection?: { residentKey?: string; userVerification?: string };
        extensions?: { credProps?: boolean };
      };
      expect(json.rp?.id).toBeTruthy();
      expect(json.rp?.name).toBeTruthy();
      expect(json.user?.id).toBeTruthy();
      expect(json.user?.name).toBeTruthy();
      expect(json.user?.displayName).toBeTruthy();
      expect(json.pubKeyCredParams?.length).toBeGreaterThan(0);
      expect(json.pubKeyCredParams?.[0]?.type).toBe("public-key");
      expect(json.authenticatorSelection?.residentKey).toBeTruthy();
      expect(json.extensions?.credProps).toBe(true);
    });

    it("rejects requests without Authorization header", async () => {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("rita@example.com", "rita").pipe(Effect.provide(layer)),
      );
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId: profile.id }),
        }),
      );
      expect(res.status).toBe(401);
    });

    // A token of type `passkey-enroll` with no `osn-access` audience is
    // refused; `verifyAccessToken`'s claim check must not admit it.
    it("rejects a JWT of type passkey-enroll", async () => {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("tess@example.com", "tess").pipe(Effect.provide(layer)),
      );

      const forged = await new SignJWT({
        sub: profile.accountId,
        type: "passkey-enroll",
        jti: crypto.randomUUID(),
      })
        .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + 300)
        .sign(config.jwtPrivateKey);

      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${forged}`,
          },
          body: JSON.stringify({ profileId: profile.id }),
        }),
      );
      expect(res.status).toBe(401);
    });

    // Begin requires a step-up token once the account has ≥1
    // passkey. A bare access token is insufficient — a stolen token
    // (XSS) cannot silently enroll a new authenticator.
    it("rejects when account has ≥1 passkey and no step-up token", async () => {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("ulla@example.com", "ulla").pipe(Effect.provide(layer)),
      );
      const tokens = await Effect.runPromise(
        svc
          .issueTokens(
            profile.id,
            profile.accountId,
            profile.email,
            profile.handle,
            profile.displayName,
          )
          .pipe(Effect.provide(layer)),
      );
      // Seed one passkey: the refusal below is the gate on a second one.
      const { passkeys: passkeysTable } = await import("@osn/db/schema");
      await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.tryPromise(() =>
            db.insert(passkeysTable).values({
              id: "pk_shonenollafg",
              accountId: profile.accountId,
              credentialId: "cred-ulla-seed",
              publicKey: "AAAA",
              counter: 0,
              transports: null,
              createdAt: new Date(),
              label: null,
              lastUsedAt: null,
              aaguid: null,
              backupEligible: false,
              backupState: false,
              updatedAt: null,
            }),
          );
        }).pipe(Effect.provide(layer)),
      );
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          body: JSON.stringify({ profileId: profile.id }),
        }),
      );
      // The service throws AuthError("Step-up required"); publicError maps
      // it to a 400 with a masked body. 400 or 403 are both acceptable
      // shapes for "missing step-up"; we care that it's NOT 200.
      expect([400, 403]).toContain(res.status);
    });

    // -----------------------------------------------------------------------
    // The enrol principal is the access token's own `sub`; a `body.profileId`
    // naming another profile on the same account is ignored, and one on
    // another account cannot move the enrolment there. A signed-in caller can
    // present a token whose `sub` is one profile while `profileId` names
    // another profile on the same account (e.g. a stale `activeProfileId`
    // after a silent token refresh re-issues for the account's default
    // profile); the enrolment belongs to the caller's own account either way,
    // so it proceeds.
    // -----------------------------------------------------------------------
    it("proceeds when body.profileId names another profile on the caller's own account", async () => {
      const svc = createAuthService(config);
      const profile = await Effect.runPromise(
        svc.registerProfile("wendy@example.com", "wendy").pipe(Effect.provide(layer)),
      );
      // Mint a token for the (default) profile the caller signed in as.
      const tokens = await Effect.runPromise(
        svc
          .issueTokens(
            profile.id,
            profile.accountId,
            profile.email,
            profile.handle,
            profile.displayName,
          )
          .pipe(Effect.provide(layer)),
      );
      // Seed a SECOND, non-default profile on the SAME account.
      const { users: usersTable } = await import("@osn/db/schema");
      const secondProfileId = "usr_wendysecond0";
      await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.tryPromise(() =>
            db.insert(usersTable).values({
              id: secondProfileId,
              accountId: profile.accountId,
              handle: "wendy_alt",
              displayName: null,
              isDefault: false,
              createdAt: new Date(),
              updatedAt: new Date(),
            }),
          );
        }).pipe(Effect.provide(layer)),
      );

      // Token sub = profile.id (default), body.profileId = secondProfileId.
      // Same account, so the caller's own step-up lets the begin proceed.
      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          body: JSON.stringify({
            profileId: secondProfileId,
            step_up_token: await stepUpFor(profile.accountId),
          }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { challenge?: string };
      expect(json.challenge).toBeTruthy();
    });

    // A caller MUST NOT be able to drive enrolment onto a DIFFERENT account by
    // supplying a foreign `body.profileId`. The principal is the token's own account; the foreign
    // profileId must be ignored, and the begin options must carry the
    // CALLER'S passkey user handle (their account), never the victim's.
    it("a foreign body.profileId never enrols on another account", async () => {
      const svc = createAuthService(config);
      const caller = await Effect.runPromise(
        svc.registerProfile("carol@example.com", "carol").pipe(Effect.provide(layer)),
      );
      const victim = await Effect.runPromise(
        svc.registerProfile("victim@example.com", "victim").pipe(Effect.provide(layer)),
      );
      expect(caller.accountId).not.toBe(victim.accountId);

      const tokens = await Effect.runPromise(
        svc
          .issueTokens(caller.id, caller.accountId, caller.email, caller.handle, caller.displayName)
          .pipe(Effect.provide(layer)),
      );

      const res = await app.handle(
        new Request("http://localhost/passkey/register/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          // Foreign profileId: the victim's profile on a DIFFERENT account.
          body: JSON.stringify({
            profileId: victim.id,
            step_up_token: await stepUpFor(caller.accountId),
          }),
        }),
      );

      // The begin proceeds for the CALLER'S own account, behind its step-up.
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        challenge?: string;
        user?: { id?: string };
      };
      expect(json.challenge).toBeTruthy();
      // The WebAuthn user handle in the options must be the caller's account
      // passkey user id — proving enrolment is bound to the caller, not the
      // victim. Resolve both account passkeyUserIds and assert.
      const { accounts: accountsTable } = await import("@osn/db/schema");
      const { Db: Db2 } = await import("@osn/db/service");
      const [callerAcct, victimAcct] = await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db2;
          const c = yield* Effect.tryPromise(() =>
            db.select().from(accountsTable).where(eq(accountsTable.id, caller.accountId)).limit(1),
          );
          const v = yield* Effect.tryPromise(() =>
            db.select().from(accountsTable).where(eq(accountsTable.id, victim.accountId)).limit(1),
          );
          return [c[0]!, v[0]!] as const;
        }).pipe(Effect.provide(layer)),
      );
      // WebAuthn options encode `user.id` as base64url of the account's
      // passkeyUserId. Decode and compare against the raw account ids.
      const decodedUserId = Buffer.from(json.user?.id ?? "", "base64url").toString("utf8");
      expect(decodedUserId).toBe(callerAcct.passkeyUserId);
      expect(decodedUserId).not.toBe(victimAcct.passkeyUserId);
    });
  });

  // -------------------------------------------------------------------------
  // Rate limiting
  // -------------------------------------------------------------------------
  describe("rate limiting", () => {
    it("returns 429 after exceeding rate limit on /handle/:handle", async () => {
      // The handle check limiter allows 30 req/min. Create a fresh app
      // so the limiter is clean.
      const freshApp = createAuthRoutes(config, layer);
      for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        const res = await freshApp.handle(
          new Request(`http://localhost/handle/test${i}`, {
            headers: { "x-forwarded-for": "1.2.3.4" },
          }),
        );
        // May be 200 or 400 depending on user existence — doesn't matter
        expect(res.status).not.toBe(429);
      }
      // the next request (over the 30/min cap) should be rate-limited
      const blocked = await freshApp.handle(
        new Request("http://localhost/handle/test99", {
          headers: { "x-forwarded-for": "1.2.3.4" },
        }),
      );
      expect(blocked.status).toBe(429);
      const json = (await blocked.json()) as { error: string };
      expect(json.error).toBe("rate_limited");
    });

    it("rate limits are per-IP — different IPs are independent", async () => {
      const freshApp = createAuthRoutes(config, layer);
      // Exhaust the limit for IP A (handle-check allows 30/min)
      for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request(`http://localhost/handle/x${i}`, {
            headers: { "x-forwarded-for": "10.0.0.1" },
          }),
        );
      }
      // IP A is blocked
      const blockedA = await freshApp.handle(
        new Request("http://localhost/handle/y", {
          headers: { "x-forwarded-for": "10.0.0.1" },
        }),
      );
      expect(blockedA.status).toBe(429);

      // IP B is not blocked
      const allowedB = await freshApp.handle(
        new Request("http://localhost/handle/y", {
          headers: { "x-forwarded-for": "10.0.0.2" },
        }),
      );
      expect(allowedB.status).not.toBe(429);
    });

    it("returns 429 on /register/begin when rate-limited", async () => {
      const freshApp = createAuthRoutes(config, layer);
      // register/begin allows 5 req/min
      for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await settledHandle(
          freshApp,
          new Request("http://localhost/register/begin", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-forwarded-for": "5.5.5.5" },
            body: JSON.stringify({
              email: `u${i}@example.com`,
              handle: `u${i}`,
              birthdate: "1990-01-01",
            }),
          }),
        );
      }
      const blocked = await settledHandle(
        freshApp,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "5.5.5.5" },
          body: JSON.stringify({
            email: "extra@example.com",
            handle: "extra",
            birthdate: "1990-01-01",
          }),
        }),
      );
      expect(blocked.status).toBe(429);
    });

    it("returns 429 on /login/passkey/begin when rate-limited", async () => {
      const freshApp = createAuthRoutes(config, layer);
      // passkey_login_begin allows 60 req/min
      for (let i = 0; i < 60; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request("http://localhost/login/passkey/begin", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-forwarded-for": "6.6.6.6" },
            body: JSON.stringify({ identifier: `u${i}@example.com` }),
          }),
        );
      }
      const blocked = await freshApp.handle(
        new Request("http://localhost/login/passkey/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "6.6.6.6" },
          body: JSON.stringify({ identifier: "extra@example.com" }),
        }),
      );
      expect(blocked.status).toBe(429);
      const json = (await blocked.json()) as { error: string };
      expect(json.error).toBe("rate_limited");
    });

    // -----------------------------------------------------------------------
    // Client-IP hardening. These use the RAW factory (no default-XFF
    // wrapper) so they observe the production fail-closed behaviour.
    // -----------------------------------------------------------------------
    it("denies (429) a header-less request under a trusted-proxy policy (fail-closed)", async () => {
      // trustedProxyCount:1 but no x-forwarded-for and no socket peer under
      // app.handle → UNRESOLVED → deny rather than sharing an "unknown" bucket.
      const freshApp = createAuthRoutesRaw(config, layer, Layer.empty, undefined, undefined, {
        trustedProxyCount: 1,
      });
      const res = await freshApp.handle(new Request("http://localhost/handle/nobody"));
      expect(res.status).toBe(429);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe("rate_limited");
    });

    it("denies (429) in direct mode when there is no socket peer (fail-closed)", async () => {
      // Default direct mode ({}). Under app.handle there is no server peer, so
      // even a populated (untrusted) XFF must not resolve a key.
      const freshApp = createAuthRoutesRaw(config, layer);
      const res = await freshApp.handle(
        new Request("http://localhost/handle/nobody", {
          headers: { "x-forwarded-for": "9.9.9.9" },
        }),
      );
      expect(res.status).toBe(429);
    });

    it("keys off the right-most XFF entry under one trusted proxy (spoof-resistant)", async () => {
      // Raw factory, trustedProxyCount:1. A spoofed left-hand entry is ignored;
      // the real (right-most) IP is what gets rate-limited. Exhaust that IP,
      // then prove a *different* right-most IP (with the SAME spoofed prefix)
      // is still allowed — i.e. the left entry never keyed the bucket.
      const freshApp = createAuthRoutesRaw(config, layer, Layer.empty, undefined, undefined, {
        trustedProxyCount: 1,
      });
      for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request(`http://localhost/handle/s${i}`, {
            headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.7" },
          }),
        );
      }
      const blocked = await freshApp.handle(
        new Request("http://localhost/handle/s99", {
          headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.7" },
        }),
      );
      expect(blocked.status).toBe(429);
      // Same spoofed left entry, different real right entry → fresh bucket.
      const allowed = await freshApp.handle(
        new Request("http://localhost/handle/s99", {
          headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.8" },
        }),
      );
      expect(allowed.status).not.toBe(429);
    });
  });

  // -------------------------------------------------------------------------
  // Rate limiter dependency injection
  //
  // Verifies the `RateLimiterBackend` abstraction: createAuthRoutes accepts
  // an injected rate limiter bundle, sync and async backends both work, and
  // the endpoint-to-limiter wiring inside the route factory is stable. This
  // is the contract the coordination store and native bindings rely on.
  // -------------------------------------------------------------------------
  describe("rate limiter dependency injection", () => {
    it("uses the injected rate limiter bundle instead of the default", async () => {
      // An "always reject" limiter — every check returns false.
      const rejectAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), handleCheck: rejectAll };

      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/handle/alice", {
          headers: { "x-forwarded-for": "9.9.9.9" },
        }),
      );
      expect(res.status).toBe(429);
      const json = (await res.json()) as { error: string };
      expect(json.error).toBe("rate_limited");
    });

    it("supports async rate limiter backends (Promise<boolean>)", async () => {
      // A backend that answers through a Promise, as the store does.
      const asyncBackend: RateLimiterBackend = {
        check: () => Promise.resolve(false),
      };
      const limiters = { ...createDefaultAuthRateLimiters(), registerBegin: asyncBackend };

      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await settledHandle(
        freshApp,
        new Request("http://localhost/register/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "8.8.8.8" },
          body: JSON.stringify({
            email: "async@example.com",
            handle: "async",
            birthdate: "1990-01-01",
          }),
        }),
      );
      expect(res.status).toBe(429);
    });

    it("fails closed when the backend rejects", async () => {
      // A store outage where check() rejects.
      const failing: RateLimiterBackend = {
        check: () => Promise.reject(new Error("store unreachable")),
      };
      const limiters = { ...createDefaultAuthRateLimiters(), handleCheck: failing };

      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/handle/alice", {
          headers: { "x-forwarded-for": "4.4.4.4" },
        }),
      );
      // Must return 429 (fail-closed), not 500 (unhandled rejection).
      expect(res.status).toBe(429);
    });

    it("passes when the injected limiter returns true", async () => {
      let checks = 0;
      const allowAll: RateLimiterBackend = {
        check: () => {
          checks += 1;
          return true;
        },
      };
      const limiters = { ...createDefaultAuthRateLimiters(), handleCheck: allowAll };

      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      // One more request than the default limiter allows from one IP: every
      // one passes, and each is asked of the injected limiter.
      const burst = AUTH_RATE_LIMITS.handleCheck.maxRequests + 1;
      for (let i = 0; i < burst; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        const res = await freshApp.handle(
          new Request(`http://localhost/handle/user${i}`, {
            headers: { "x-forwarded-for": "7.7.7.7" },
          }),
        );
        expect(res.status).toBe(200);
      }
      expect(checks).toBe(burst);
    });
  });

  // -------------------------------------------------------------------------
  // Profile switching
  // -------------------------------------------------------------------------

  describe("GET /profiles/list", () => {
    async function getAccessToken(): Promise<{ accessToken: string; profileId: string }> {
      const capture = buildEmailCapture(layer);
      const verifiedApp = createAuthRoutes(config, capture.layer);
      const completeRes = await signedUp(
        verifiedApp,
        capture.recorded,
        "profiles@example.com",
        "profilelist",
        { displayName: "Profile List" },
      );
      const json = (await completeRes.json()) as {
        profileId: string;
        session: { access_token: string };
      };
      return { accessToken: json.session.access_token, profileId: json.profileId };
    }

    it("returns the list of profiles for a valid access token", async () => {
      const { accessToken } = await getAccessToken();
      const res = await app.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        profiles: { id: string; handle: string }[];
        maxProfiles: number;
      };
      expect(json.profiles).toHaveLength(1);
      expect(json.profiles[0]!.handle).toBe("profilelist");
      // Sign-up gives every account five.
      expect(json.maxProfiles).toBe(5);
    });

    // The cap is the account's own row, so an account given more reads more.
    it("answers the account's own cap once it is raised", async () => {
      const { accessToken, profileId } = await getAccessToken();
      await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          const [owner] = yield* Effect.promise(() =>
            db.select({ accountId: users.accountId }).from(users).where(eq(users.id, profileId)),
          );
          yield* Effect.promise(() =>
            db.update(accounts).set({ maxProfiles: 8 }).where(eq(accounts.id, owner!.accountId)),
          );
        }).pipe(Effect.provide(layer)),
      );
      const res = await app.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(((await res.json()) as { maxProfiles: number }).maxProfiles).toBe(8);
    });

    // per-user profile list — never cached or stored.
    it("sets cache-control: private, no-store", async () => {
      const { accessToken } = await getAccessToken();
      const res = await app.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    it("returns error with an invalid token", async () => {
      const res = await app.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: "Bearer not.a.valid.token" },
        }),
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    });

    it("rate limits profile list requests", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), profileList: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/profiles/list", {
          headers: {
            "x-forwarded-for": "10.10.10.10",
          },
        }),
      );
      expect(res.status).toBe(429);
    });
  });

  describe("POST /profiles/switch", () => {
    async function registerAndGetTokens(): Promise<{
      accessToken: string;
      profileId: string;
    }> {
      const capture = buildEmailCapture(layer);
      const verifiedApp = createAuthRoutes(config, capture.layer);
      const completeRes = await signedUp(
        verifiedApp,
        capture.recorded,
        "switch@example.com",
        "switchrt",
        { displayName: "Switch Test" },
      );
      const json = (await completeRes.json()) as {
        profileId: string;
        session: { access_token: string };
      };
      return { accessToken: json.session.access_token, profileId: json.profileId };
    }

    it("switches to an owned profile and returns a new access token", async () => {
      const { accessToken, profileId } = await registerAndGetTokens();
      const res = await app.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({
            profile_id: profileId,
          }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        access_token: string;
        expires_in: number;
        profile: { id: string; handle: string };
      };
      expect(json.access_token).toBeTruthy();
      expect(json.expires_in).toBe(300);
      expect(json.profile.handle).toBe("switchrt");
    });

    it("returns error for non-existent profile", async () => {
      const { accessToken } = await registerAndGetTokens();
      const res = await app.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({
            profile_id: "usr_aabbccddeeff",
          }),
        }),
      );
      // The caller's session is live, so the refusal is the switch's own: no
      // such profile, answered as any other refused switch.
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    });

    it("returns error for invalid access token", async () => {
      const res = await app.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer not.a.token" },
          body: JSON.stringify({
            profile_id: "usr_aabbccddeeff",
          }),
        }),
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    });

    it("rate limits profile switch requests", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), profileSwitch: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.10.10.10",
            Authorization: "Bearer any",
          },
          body: JSON.stringify({
            profile_id: "usr_aabbccddeeff",
          }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });

  describe("recovery codes", () => {
    async function registerForRecovery(): Promise<{
      accessToken: string;
      email: string;
      identifier: string;
      stepUpToken: string;
    }> {
      const capture = buildEmailCapture(layer);
      const verifiedApp = createAuthRoutes(config, capture.layer);
      const completeRes = await signedUp(
        verifiedApp,
        capture.recorded,
        "recovery-user@example.com",
        "recoveryuser",
        { displayName: "Recovery User" },
      );
      const json = (await completeRes.json()) as {
        session: { access_token: string };
      };
      const accessToken = json.session.access_token;

      // `/recovery/generate` requires a step-up token; drive the emailed link
      // so the caller can attach it.
      const stepUpToken = await stepUpThroughRoutes(
        verifiedApp,
        accessToken,
        capture.recorded,
        "recovery_generate",
      );
      return {
        accessToken,
        email: "recovery-user@example.com",
        identifier: "recoveryuser",
        stepUpToken,
      };
    }

    it("POST /recovery/generate returns 10 codes with the expected shape", async () => {
      const { accessToken, stepUpToken } = await registerForRecovery();
      const res = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { recoveryCodes: string[] };
      expect(json.recoveryCodes).toHaveLength(10);
      for (const c of json.recoveryCodes) {
        expect(c).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
      }
    });

    // the plaintext codes cross the wire here and only here —
    // never cached or stored.
    it("POST /recovery/generate sets cache-control: no-store", async () => {
      const { accessToken, stepUpToken } = await registerForRecovery();
      const res = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    it("POST /recovery/generate without an access token returns 401", async () => {
      const res = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      );
      expect(res.status).toBe(401);
    });

    // An access token alone is not enough; a step-up ceremony must have
    // completed.
    it("POST /recovery/generate without a step-up token returns 403", async () => {
      const { accessToken } = await registerForRecovery();
      const res = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: "{}",
        }),
      );
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("step_up_required");
    });

    it("GET /recovery/status reports an empty set before any generate", async () => {
      const { accessToken } = await registerForRecovery();
      const res = await app.handle(
        new Request("http://localhost/recovery/status", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ active: 0, total: 0, generatedAt: null });
    });

    it("GET /recovery/status counts the generated set and dates it", async () => {
      const { accessToken, stepUpToken } = await registerForRecovery();
      await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      const res = await app.handle(
        new Request("http://localhost/recovery/status", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        active: number;
        total: number;
        generatedAt: number | null;
      };
      expect(json.active).toBe(10);
      expect(json.total).toBe(10);
      expect(json.generatedAt).toBeTypeOf("number");
    });

    it("GET /recovery/status sets cache-control: no-store", async () => {
      const { accessToken } = await registerForRecovery();
      const res = await app.handle(
        new Request("http://localhost/recovery/status", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    // Counts only, no secret — but still the caller's own account, so an
    // anonymous read must not resolve to anybody's numbers.
    it("GET /recovery/status without an access token returns 401", async () => {
      const res = await app.handle(new Request("http://localhost/recovery/status"));
      expect(res.status).toBe(401);
    });

    // The header is the first statement, so the 401 carries it too — the
    // rejection path a 200-only test cannot see.
    it("GET /recovery/status sets cache-control: no-store even on the 401 rejection", async () => {
      const res = await app.handle(new Request("http://localhost/recovery/status"));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    it("POST /login/recovery/complete returns a session cookie on success", async () => {
      const { accessToken, email, stepUpToken } = await registerForRecovery();
      const genRes = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      const { recoveryCodes: codes } = (await genRes.json()) as { recoveryCodes: string[] };

      const loginRes = await app.handle(
        new Request("http://localhost/login/recovery/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: email, code: codes[0] }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as {
        session: { access_token: string };
        profile: { handle: string };
      };
      expect(loginJson.session.access_token).toBeTruthy();
      expect(loginJson.profile.handle).toBe("recoveryuser");
      expect(loginRes.headers.get("set-cookie")).toContain("osn_session=");
    });

    it("POST /login/recovery/complete rejects a reused code", async () => {
      const { accessToken, email, stepUpToken } = await registerForRecovery();
      const genRes = await app.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      const { recoveryCodes: codes } = (await genRes.json()) as { recoveryCodes: string[] };

      await app.handle(
        new Request("http://localhost/login/recovery/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: email, code: codes[0] }),
        }),
      );
      const replay = await app.handle(
        new Request("http://localhost/login/recovery/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: email, code: codes[0] }),
        }),
      );
      expect(replay.status).toBe(400);
    });

    it("rate limits recovery generate requests", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), recoveryGenerate: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.10.10.10",
            Authorization: "Bearer any",
          },
          body: "{}",
        }),
      );
      expect(res.status).toBe(429);
    });

    it("rate limits recovery login requests", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), recoveryComplete: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/login/recovery/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "10.10.10.10" },
          body: JSON.stringify({ identifier: "x@y.com", code: "aaaa-bbbb-cccc-dddd" }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });

  // ---------------------------------------------------------------------------
  // Step-up (sudo) ceremonies
  //
  // Service-layer behaviour is exercised in services/step-up.test.ts; these
  // tests pin the HTTP wire contract: Bearer-auth gate, rate-limiter wiring,
  // response shape (snake_case `step_up_token` + `expires_in`), and the
  // begin-needs-passkeys failure mode.
  // ---------------------------------------------------------------------------
  describe("step-up routes", () => {
    function appWithCapturingEmail(): {
      app: ReturnType<typeof createAuthRoutes>;
      captured: { readonly recorded: () => readonly RecordedEmail[] };
    } {
      const cap = buildEmailCapture(layer);
      return { app: createAuthRoutes(config, cap.layer), captured: { recorded: cap.recorded } };
    }

    it("POST /step-up/email/begin returns 401 without Bearer auth", async () => {
      const res = await app.handle(
        new Request("http://localhost/step-up/email/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ purpose: "recovery_generate" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("POST /step-up/email/{begin,status} mints a token the recovery gate accepts", async () => {
      const { app: freshApp, captured } = appWithCapturingEmail();
      const accessToken = await registerAndGetAccessToken(
        freshApp,
        captured,
        "su-route@example.com",
        "suroute",
      );

      const stepUpToken = await stepUpThroughRoutes(
        freshApp,
        accessToken,
        captured.recorded,
        "recovery_generate",
      );
      expect(stepUpToken).toMatch(/^eyJ/);

      // The minted token now satisfies the /recovery/generate gate.
      const recoveryRes = await freshApp.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(recoveryRes.status).toBe(200);
    });

    it("POST /step-up/passkey/begin rejects accounts without passkeys", async () => {
      // An account with no passkey and an ordinary session: no sign-up makes
      // one any more (its session stays restricted until the passkey is in),
      // so the store seeds it, as an account from before that held one.
      const { app: freshApp } = appWithCapturingEmail();
      const svc = createAuthService(config);
      const accessToken = await Effect.runPromise(
        svc.registerProfile("su-pkbegin@example.com", "supkbegin").pipe(
          Effect.flatMap((user) =>
            svc.issueTokens(user.id, user.accountId, user.email, user.handle, user.displayName),
          ),
          Effect.map((issued) => issued.accessToken),
          Effect.provide(layer),
        ),
      );
      const res = await freshApp.handle(
        new Request("http://localhost/step-up/passkey/begin", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      // Service surfaces "No passkeys registered" → 400 via publicError mapping.
      expect([400, 404]).toContain(res.status);
    });

    it("rate limits step-up email begin requests", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), stepUpEmailBegin: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/step-up/email/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.10.10.10",
            Authorization: "Bearer any",
          },
          body: JSON.stringify({ purpose: "recovery_generate" }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });

  // ---------------------------------------------------------------------------
  // Session introspection + revocation
  // ---------------------------------------------------------------------------
  describe("session routes", () => {
    async function setup(): Promise<{
      app: ReturnType<typeof createAuthRoutes>;
      accessToken: string;
      cookieHeader: string;
    }> {
      const capture = buildEmailCapture(layer);
      const freshApp = createAuthRoutes(config, capture.layer);
      const completeRes = await signedUp(
        freshApp,
        capture.recorded,
        "sess-route@example.com",
        "sessroute",
      );
      const json = (await completeRes.json()) as {
        session: { access_token: string };
      };
      // Extract the session cookie so follow-up requests can identify
      // themselves as the "current" device.
      const setCookie = completeRes.headers.get("set-cookie") ?? "";
      const cookieName = setCookie.split("=")[0]!;
      const cookieValue = setCookie.split("=")[1]!.split(";")[0]!;
      return {
        app: freshApp,
        accessToken: json.session.access_token,
        cookieHeader: `${cookieName}=${cookieValue}`,
      };
    }

    it("GET /sessions requires Bearer auth", async () => {
      const res = await app.handle(new Request("http://localhost/sessions"));
      expect(res.status).toBe(401);
    });

    it("GET /sessions lists the caller's sessions and flags isCurrent via cookie", async () => {
      const { app: freshApp, accessToken, cookieHeader } = await setup();
      const res = await freshApp.handle(
        new Request("http://localhost/sessions", {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Cookie: cookieHeader,
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        sessions: Array<{ id: string; isCurrent: boolean }>;
      };
      expect(json.sessions).toHaveLength(1);
      expect(json.sessions[0]!.isCurrent).toBe(true);
      expect(json.sessions[0]!.id).toMatch(/^[0-9a-f]{16}$/);
      // Exactly these keys: the sign-in time comes through, and nothing more
      // about the session (its full hash, an address, the row's `created_at`).
      expect(Object.keys(json.sessions[0]!).toSorted()).toEqual([
        "expiresAt",
        "id",
        "isCurrent",
        "lastUsedAt",
        "signedInAt",
        "uaLabel",
      ]);
    });

    // per-user session metadata, direct sibling of
    // GET /account/security-events.
    it("GET /sessions sets cache-control: private, no-store", async () => {
      const { app: freshApp, accessToken, cookieHeader } = await setup();
      const res = await freshApp.handle(
        new Request("http://localhost/sessions", {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Cookie: cookieHeader,
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    it("DELETE /sessions/:id clears the cookie when the caller revokes their own session", async () => {
      const { app: freshApp, accessToken, cookieHeader } = await setup();
      const listRes = await freshApp.handle(
        new Request("http://localhost/sessions", {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Cookie: cookieHeader,
          },
        }),
      );
      const list = (await listRes.json()) as { sessions: Array<{ id: string }> };
      const own = list.sessions[0]!.id;

      const delRes = await freshApp.handle(
        new Request(`http://localhost/sessions/${own}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Cookie: cookieHeader,
          },
        }),
      );
      expect(delRes.status).toBe(200);
      expect(delRes.headers.get("set-cookie") ?? "").toMatch(/Max-Age=0/);
      const body = (await delRes.json()) as { revokedSelf: boolean };
      expect(body.revokedSelf).toBe(true);
    });

    it("DELETE /sessions/:id rejects malformed handles via path regex", async () => {
      const { app: freshApp, accessToken } = await setup();
      const res = await freshApp.handle(
        new Request("http://localhost/sessions/not-a-hex-handle", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      // Elysia returns 422 when the param fails its schema. Either that or
      // a 400/404 is acceptable — the point is the route doesn't mistake
      // a garbage handle for a valid target.
      expect([400, 404, 422]).toContain(res.status);
    });

    it("POST /sessions/revoke-all-other succeeds when the cookie is present", async () => {
      const { app: freshApp, accessToken, cookieHeader } = await setup();
      const res = await freshApp.handle(
        new Request("http://localhost/sessions/revoke-all-other", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Cookie: cookieHeader,
          },
        }),
      );
      expect(res.status).toBe(200);
    });
  });

  // ---------------------------------------------------------------------------
  // Email change
  // ---------------------------------------------------------------------------
  describe("email change routes", () => {
    async function setupWithStepUp(): Promise<{
      app: ReturnType<typeof createAuthRoutes>;
      accessToken: string;
      captured: { recorded: () => readonly RecordedEmail[] };
    }> {
      const cap = buildEmailCapture(layer);
      const freshApp = createAuthRoutes(config, cap.layer);
      const completeRes = await signedUp(freshApp, cap.recorded, "ec-route@example.com", "ecroute");
      const json = (await completeRes.json()) as {
        session: { access_token: string };
      };
      return {
        app: freshApp,
        accessToken: json.session.access_token,
        captured: { recorded: cap.recorded },
      };
    }

    /** Begins a change to `newEmail` and confirms the link mailed there. */
    async function confirmedChange(
      freshApp: ReturnType<typeof createAuthRoutes>,
      accessToken: string,
      recorded: () => readonly RecordedEmail[],
      newEmail: string,
    ) {
      const { res, body } = await beginEmailChangeThroughRoutes(freshApp, accessToken, newEmail);
      expect(res.status).toBe(200);
      const link = linkForRequest(recorded(), body.requestId)!;
      const confirmed = await confirmThroughRoutes(
        freshApp,
        body.requestId,
        link.linkSecret,
        body.pairingCode,
      );
      expect(confirmed.status).toBe(200);
      return body;
    }

    it("POST /account/email/begin requires Bearer auth", async () => {
      const res = await app.handle(
        new Request("http://localhost/account/email/begin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ new_email: "x@example.com" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("POST /account/email/:requestId/complete refuses a missing or invalid bearer token", async () => {
      const attempts: Record<string, string>[] = [
        { "Content-Type": "application/json" },
        { "Content-Type": "application/json", Authorization: "Bearer not.a.jwt" },
      ];
      for (const headers of attempts) {
        const res = await app.handle(
          new Request("http://localhost/account/email/emailchange_0123456789ab/complete", {
            method: "POST",
            headers,
            body: JSON.stringify({ claimSecret: "a".repeat(64), step_up_token: "not.a.jwt" }),
          }),
        );
        expect(res.status).toBe(401);
      }
    });

    it("end-to-end: begin → confirm → step-up → complete swaps the email", async () => {
      const { app: freshApp, accessToken, captured } = await setupWithStepUp();

      // 1. Begin — mails a link to the new address; its page confirms.
      const request = await confirmedChange(
        freshApp,
        accessToken,
        captured.recorded,
        "ec-route-next@example.com",
      );
      const status = await emailChangeStatusThroughRoutes(
        freshApp,
        accessToken,
        request.requestId,
        request.claimSecret,
      );
      expect(await status.json()).toEqual({ status: "confirmed" });

      // 2. Mint a step-up token for the complete step.
      const stepUpToken = await mintStepUp(
        freshApp,
        accessToken,
        captured.recorded,
        "email_change",
      );

      // 3. Complete — atomic swap.
      const completeRes = await completeEmailChangeThroughRoutes(
        freshApp,
        accessToken,
        request.requestId,
        request.claimSecret,
        stepUpToken,
      );
      expect(completeRes.status).toBe(200);
      const json = (await completeRes.json()) as { email: string };
      expect(json.email).toBe("ec-route-next@example.com");
    });

    it("a completed change lists an email_changed event naming the device that made it", async () => {
      const { app: freshApp, accessToken, captured } = await setupWithStepUp();
      const request = await confirmedChange(
        freshApp,
        accessToken,
        captured.recorded,
        "ec-route-event@example.com",
      );
      const stepUpToken = await mintStepUp(
        freshApp,
        accessToken,
        captured.recorded,
        "email_change",
      );

      const completeRes = await completeEmailChangeThroughRoutes(
        freshApp,
        accessToken,
        request.requestId,
        request.claimSecret,
        stepUpToken,
        {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0",
        },
      );
      expect(completeRes.status).toBe(200);

      const listRes = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(listRes.status).toBe(200);
      const { events } = (await listRes.json()) as {
        events: Array<{ kind: string; uaLabel: string | null }>;
      };
      const changed = events.filter((e) => e.kind === "email_changed");
      expect(changed).toHaveLength(1);
      expect(changed[0]!.uaLabel).toBe("Firefox on macOS");
    });

    it("a fresh email_changed event is held: 403 email_change_held alone, left by ack-all", async () => {
      const { app: freshApp, accessToken, captured } = await setupWithStepUp();
      const request = await confirmedChange(
        freshApp,
        accessToken,
        captured.recorded,
        "ec-route-held@example.com",
      );
      const changeToken = await mintStepUp(
        freshApp,
        accessToken,
        captured.recorded,
        "email_change",
      );
      const completeRes = await completeEmailChangeThroughRoutes(
        freshApp,
        accessToken,
        request.requestId,
        request.claimSecret,
        changeToken,
      );
      expect(completeRes.status).toBe(200);
      const list = async () => {
        const res = await freshApp.handle(
          new Request("http://localhost/account/security-events", {
            headers: { Authorization: `Bearer ${accessToken}` },
          }),
        );
        return (
          (await res.json()) as { events: Array<{ id: string; kind: string; createdAt: number }> }
        ).events;
      };
      const event = (await list()).find((e) => e.kind === "email_changed")!;

      const ackToken = await mintStepUp(
        freshApp,
        accessToken,
        captured.recorded,
        "security_event_ack",
      );
      const single = await freshApp.handle(
        new Request(`http://localhost/account/security-events/${event.id}/ack`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ step_up_token: ackToken }),
        }),
      );
      expect(single.status).toBe(403);
      expect(await single.json()).toEqual({
        error: "email_change_held",
        holdEndsAt: event.createdAt + 7 * 24 * 60 * 60,
      });

      const allToken = await mintStepUp(
        freshApp,
        accessToken,
        captured.recorded,
        "security_event_ack",
      );
      const all = await freshApp.handle(
        new Request("http://localhost/account/security-events/ack-all", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ step_up_token: allToken }),
        }),
      );
      expect(all.status).toBe(200);
      expect((await list()).map((e) => e.id)).toContain(event.id);
    });

    it("POST /account/email/:requestId/complete refuses an invalid step-up token", async () => {
      const { app: freshApp, accessToken, captured } = await setupWithStepUp();
      const request = await confirmedChange(
        freshApp,
        accessToken,
        captured.recorded,
        "ec-nostepup@example.com",
      );
      const res = await completeEmailChangeThroughRoutes(
        freshApp,
        accessToken,
        request.requestId,
        request.claimSecret,
        "not.a.jwt",
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    });

    it("rate limits /account/email/begin aggressively (3/hr)", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), emailChangeBegin: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/account/email/begin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.10.10.10",
            Authorization: "Bearer any",
          },
          body: JSON.stringify({ new_email: "x@example.com" }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });

  // ---------------------------------------------------------------------------
  // Security events
  // ---------------------------------------------------------------------------
  describe("security events routes", () => {
    async function setupWithRecovery(): Promise<{
      app: ReturnType<typeof createAuthRoutes>;
      accessToken: string;
      /** Every mail sent, for reading a step-up link back. */
      recorded: () => readonly RecordedEmail[];
      generatedEventId: string;
    }> {
      // Drive the full register → step-up → /recovery/generate ceremony so
      // there's exactly one unacked recovery_code_generate event on the
      // account by the time we hit GET /account/security-events, beside the
      // `passkey_register` event the sign-up's first passkey recorded.
      const cap = buildEmailCapture(layer);
      const freshApp = createAuthRoutes(config, cap.layer);

      const completeRes = await signedUp(
        freshApp,
        cap.recorded,
        "sev-route@example.com",
        "sevroute",
      );
      const {
        session: { access_token: accessToken },
      } = (await completeRes.json()) as { session: { access_token: string } };

      const stepUpToken = await mintStepUp(
        freshApp,
        accessToken,
        cap.recorded,
        "recovery_generate",
      );

      // Generate recovery codes — this records the security_events row.
      await freshApp.handle(
        new Request("http://localhost/recovery/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );

      // Fetch to capture the event id.
      const listRes = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      const { events } = (await listRes.json()) as {
        events: Array<{ id: string; kind: string }>;
      };
      return {
        app: freshApp,
        accessToken,
        recorded: cap.recorded,
        generatedEventId: events.find((e) => e.kind === "recovery_code_generate")!.id,
      };
    }

    it("GET /account/security-events requires Bearer auth", async () => {
      const res = await app.handle(new Request("http://localhost/account/security-events"));
      expect(res.status).toBe(401);
      // the header is set above the guards, so it lands on the
      // rejections too — not only on the 200.
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    it("GET /account/security-events surfaces the recovery_code_generate event end-to-end", async () => {
      const { app: freshApp, accessToken } = await setupWithRecovery();
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        events: Array<{
          id: string;
          kind: string;
          createdAt: number;
          uaLabel: string | null;
          ipHash: string | null;
        }>;
      };
      expect(json.events.map((e) => e.kind).toSorted()).toEqual([
        "passkey_register",
        "recovery_code_generate",
      ]);
      const generated = json.events.find((e) => e.kind === "recovery_code_generate")!;
      expect(generated.id).toMatch(/^sev_[a-f0-9]{12}$/);
      // The route's `response` schema deletes any key it doesn't declare, so
      // pin the whole `SecurityEventSummary` key set: dropping `createdAt` or
      // `uaLabel` would quietly leave the banner unable to say when the event
      // happened or which device caused it.
      expect(Object.keys(generated).toSorted()).toEqual([
        "createdAt",
        "id",
        "ipHash",
        "kind",
        "uaLabel",
      ]);
      expect(typeof generated.createdAt).toBe("number");
    });

    // the list is per-user and names auth events — nothing may
    // cache or store it.
    it("GET /account/security-events sets cache-control: private, no-store", async () => {
      const { app: freshApp, accessToken } = await setupWithRecovery();
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    // An access-token-only ack would let an XSS silently dismiss the
    // very banner that warns about its own compromise.
    it("POST /account/security-events/:id/ack without a step-up token returns 403", async () => {
      const { app: freshApp, accessToken, generatedEventId } = await setupWithRecovery();
      const ackRes = await freshApp.handle(
        new Request(`http://localhost/account/security-events/${generatedEventId}/ack`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: "{}",
        }),
      );
      expect(ackRes.status).toBe(403);
      expect(((await ackRes.json()) as { error: string }).error).toBe("step_up_required");
    });

    it("POST /account/security-events/:id/ack with a valid step-up token hides the event from subsequent lists", async () => {
      const { app: freshApp, accessToken, recorded, generatedEventId } = await setupWithRecovery();
      const stepUpToken = await mintStepUp(freshApp, accessToken, recorded, "security_event_ack");
      const ackRes = await freshApp.handle(
        new Request(`http://localhost/account/security-events/${generatedEventId}/ack`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(ackRes.status).toBe(200);
      expect((await ackRes.json()) as { acknowledged: boolean }).toEqual({ acknowledged: true });

      // List again — only the sign-up's own passkey event is left.
      const listAfter = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      const json = (await listAfter.json()) as { events: Array<{ id: string; kind: string }> };
      expect(json.events.map((e) => e.id)).not.toContain(generatedEventId);
      expect(json.events.map((e) => e.kind)).toEqual(["passkey_register"]);
    });

    it("POST /account/security-events/:id/ack rejects malformed ids via path regex", async () => {
      const { app: freshApp, accessToken, recorded } = await setupWithRecovery();
      const stepUpToken = await mintStepUp(freshApp, accessToken, recorded, "security_event_ack");
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events/not-a-valid-id/ack", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      // Elysia returns 422 when the param fails its schema — other status
      // codes would indicate the service silently accepted a garbage id.
      expect([400, 404, 422]).toContain(res.status);
    });

    it("POST /account/security-events/:id/ack for a nonexistent id returns 200 with acknowledged:false", async () => {
      const { app: freshApp, accessToken, recorded } = await setupWithRecovery();
      const stepUpToken = await mintStepUp(freshApp, accessToken, recorded, "security_event_ack");
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events/sev_000000000000/ack", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(res.status).toBe(200);
      expect((await res.json()) as { acknowledged: boolean }).toEqual({ acknowledged: false });
    });

    it("POST /account/security-events/ack-all dismisses every unacked event in one call", async () => {
      const { app: freshApp, accessToken, recorded } = await setupWithRecovery();
      // Generate two more events so there are 4 unacked rows: three
      // generates and the sign-up's first passkey.
      for (const _ of [1, 2]) {
        // eslint-disable-next-line no-await-in-loop -- each step-up reads its own mailed link
        const freshStepUp = await mintStepUp(freshApp, accessToken, recorded, "recovery_generate");
        // eslint-disable-next-line no-await-in-loop -- each generate depends on the prior step-up mint
        await freshApp.handle(
          new Request("http://localhost/recovery/generate", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ step_up_token: freshStepUp }),
          }),
        );
      }

      const stepUpToken = await mintStepUp(freshApp, accessToken, recorded, "security_event_ack");
      const ackAllRes = await freshApp.handle(
        new Request("http://localhost/account/security-events/ack-all", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ step_up_token: stepUpToken }),
        }),
      );
      expect(ackAllRes.status).toBe(200);
      expect((await ackAllRes.json()) as { acknowledged: number }).toEqual({ acknowledged: 4 });

      const listAfter = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(((await listAfter.json()) as { events: unknown[] }).events).toHaveLength(0);
    });

    it("POST /account/security-events/ack-all without a step-up token returns 403", async () => {
      const { app: freshApp, accessToken } = await setupWithRecovery();
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events/ack-all", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: "{}",
        }),
      );
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("step_up_required");
    });

    it("rate limits /account/security-events when the backend says no", async () => {
      const denyAll: RateLimiterBackend = { check: () => false };
      const limiters = { ...createDefaultAuthRateLimiters(), securityEventList: denyAll };
      const freshApp = createAuthRoutes(config, layer, Layer.empty, limiters);
      const res = await freshApp.handle(
        new Request("http://localhost/account/security-events", {
          headers: { Authorization: "Bearer any" },
        }),
      );
      expect(res.status).toBe(429);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });
  });
});
