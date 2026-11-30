/**
 * The name a new passkey gets when nobody has named it yet, read back through
 * `GET /passkeys` as Settings → Passkeys shows it.
 *
 * It comes from the enrolment's own request: the kind of authenticator for
 * one that lives off the device (a security key, or a phone used over QR),
 * otherwise the browser and system that sent `/passkey/register/complete`
 * ("Safari on iOS"), and "Passkey" when the User-Agent names neither. A name
 * the account already holds gets the next free number ("… #2"), so two
 * passkeys never share a default name and a person can tell which to remove.
 */

import { passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Effect } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
// Wrapped factory (trust XFF under app.handle). See helpers/routes.
import { createAuthRoutes } from "../helpers/routes";
import { noneAttestation, type CreationOptions } from "../helpers/soft-authenticator";
import { mintStepUpToken } from "../helpers/step-up-session";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UNRECOGNISED = "curl/8.7.1";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("a new passkey's default name", () => {
  let layer: ReturnType<typeof createTestLayer>;
  let app: ReturnType<typeof createAuthRoutes>;
  let auth: ReturnType<typeof createAuthService>;

  beforeEach(() => {
    layer = createTestLayer();
    app = createAuthRoutes(config, layer);
    auth = createAuthService(config);
  });

  /** An account with an ordinary session and no passkey yet. */
  async function account(email: string, handle: string) {
    const profile = await Effect.runPromise(
      auth.registerProfile(email, handle).pipe(Effect.provide(layer)),
    );
    const tokens = await Effect.runPromise(
      auth
        .issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        )
        .pipe(Effect.provide(layer)),
    );
    return { profileId: profile.id, accountId: profile.accountId, token: tokens.accessToken };
  }

  /**
   * One enrolment through the routes, behind a fresh `passkey_register`
   * step-up, from a browser sending `userAgent`. `attachment` and
   * `transports` are what that browser reports for the new credential.
   */
  async function enrol(
    who: { profileId: string; accountId: string; token: string },
    userAgent: string | null,
    // What the browser reports, as it sends it: a broken client can send any
    // JSON here, and the name must still come out.
    reported: { attachment?: string; transports?: unknown } = {},
  ) {
    const stepUp = await Effect.runPromise(
      mintStepUpToken(auth, who.accountId, "otp", "passkey_register").pipe(Effect.provide(layer)),
    );
    const headers: Record<string, string> = {
      Authorization: `Bearer ${who.token}`,
      "Content-Type": "application/json",
      ...(userAgent === null ? {} : { "User-Agent": userAgent }),
    };
    const begun = await app.handle(
      new Request("http://localhost/passkey/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: who.profileId, step_up_token: stepUp }),
      }),
    );
    expect(begun.status).toBe(200);
    const made = await noneAttestation(
      (await begun.json()) as CreationOptions,
      config.origin,
      config.rpId,
    );
    const attestation = {
      ...made,
      ...(reported.attachment ? { authenticatorAttachment: reported.attachment } : {}),
      response: { ...made.response, transports: reported.transports ?? made.response.transports },
    };
    const completed = await app.handle(
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: who.profileId, attestation }),
      }),
    );
    expect(completed.status).toBe(200);
  }

  /** A passkey row as an older write may have left it, with `transports` stored as given. */
  async function seedRow(accountId: string, id: string, transports: string) {
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.insert(passkeys).values({
            id,
            accountId,
            credentialId: `cred-${id}`,
            publicKey: "AAAA",
            counter: 0,
            transports,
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
  }

  /**
   * The names `GET /passkeys` lists, sorted: the passkeys of one test share a
   * second, so the list's own order says nothing about which came first.
   */
  async function names(token: string): Promise<(string | null)[]> {
    const res = await app.handle(
      new Request("http://localhost/passkeys", { headers: { Authorization: `Bearer ${token}` } }),
    );
    expect(res.status).toBe(200);
    const listed = (await res.json()) as { passkeys: { label: string | null }[] };
    return listed.passkeys.map((p) => p.label).toSorted();
  }

  it("names two passkeys from different devices differently, and numbers a second from the same one", async () => {
    const who = await account("pk-names@example.com", "pknames");
    await enrol(who, IPHONE_SAFARI);
    await enrol(who, WINDOWS_CHROME);
    await enrol(who, WINDOWS_CHROME);

    expect(await names(who.token)).toEqual([
      "Chrome on Windows",
      "Chrome on Windows #2",
      "Safari on iOS",
    ]);
  });

  it("says Passkey, never Unknown device, when the browser names nothing it knows", async () => {
    const who = await account("pk-unknown@example.com", "pkunknown");
    await enrol(who, UNRECOGNISED);
    await enrol(who, null);
    expect(await names(who.token)).toEqual(["Passkey", "Passkey #2"]);
  });

  // A broken client can send any JSON as the transports. The name reads only
  // a list of strings, and only that is stored, so the next enrolment's
  // options (which list every stored passkey's transports) still answer.
  it("names and stores only a list of transport strings, so the next enrolment still begins", async () => {
    const who = await account("pk-malformed@example.com", "pkmalformed");
    await enrol(who, WINDOWS_CHROME, { attachment: "cross-platform", transports: "usb" });
    await enrol(who, WINDOWS_CHROME, { attachment: "cross-platform", transports: [7, "hybrid"] });
    await enrol(who, WINDOWS_CHROME);
    expect(await names(who.token)).toEqual([
      "Chrome on Windows",
      "Phone or tablet",
      "Security key",
    ]);
  });

  it("names an authenticator off the device by its kind, whatever the browser", async () => {
    const who = await account("pk-roaming@example.com", "pkroaming");
    await enrol(who, WINDOWS_CHROME, { attachment: "cross-platform", transports: ["usb"] });
    await enrol(who, WINDOWS_CHROME, {
      attachment: "cross-platform",
      transports: ["hybrid", "internal"],
    });
    await enrol(who, WINDOWS_CHROME, { attachment: "platform", transports: ["internal"] });

    expect(await names(who.token)).toEqual([
      "Chrome on Windows",
      "Phone or tablet",
      "Security key",
    ]);
  });

  // Rows stored before only lists were kept: neither the list nor the next
  // enrolment's options trip over them.
  it("reads a stored transports value that is not a list as none", async () => {
    const who = await account("pk-oldrows@example.com", "pkoldrows");
    await seedRow(who.accountId, "pk_0000000000a1", '"usb"');
    await seedRow(who.accountId, "pk_0000000000a2", "{not json");
    await enrol(who, IPHONE_SAFARI);
    expect(await names(who.token)).toEqual(["Safari on iOS", null, null]);
  });
});
