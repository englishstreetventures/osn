import { describe, expect, it } from "vitest";

import {
  CIRCULAR_PLACEHOLDER,
  REDACT_KEYS,
  redact,
  REDACTION_PLACEHOLDER,
} from "../src/logger/redact";

describe("redact", () => {
  it("passes primitives through unchanged", () => {
    expect(redact("hello")).toBe("hello");
    expect(redact(42)).toBe(42);
    expect(redact(true)).toBe(true);
    expect(redact(null)).toBe(null);
    expect(redact(undefined)).toBe(undefined);
  });

  it("redacts OAuth / first-party token responses", () => {
    const input = {
      profileId: "u_123",
      accessToken: "eyJ...",
      refreshToken: "eyJ...",
      idToken: "eyJ...",
      enrollmentToken: "enroll_xyz",
      access_token: "eyJ...",
      refresh_token: "eyJ...",
      id_token: "eyJ...",
      enrollment_token: "enroll_xyz",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.profileId).toBe("u_123");
    expect(out.accessToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.refreshToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.idToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.enrollmentToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.access_token).toBe(REDACTION_PLACEHOLDER);
    expect(out.refresh_token).toBe(REDACTION_PLACEHOLDER);
    expect(out.id_token).toBe(REDACTION_PLACEHOLDER);
    expect(out.enrollment_token).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts an emailed link's secrets and every value that says which candidate is right", () => {
    const input = {
      requestId: "signup_0123456789ab",
      linkSecret: "a".repeat(64),
      claimSecret: "b".repeat(64),
      retireSecret: "c".repeat(64),
      pairingCode: "47",
      pairingCandidates: ["12", "33", "47", "68", "90"],
      pairingPick: "47",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.requestId).toBe("signup_0123456789ab");
    expect(out.linkSecret).toBe(REDACTION_PLACEHOLDER);
    expect(out.claimSecret).toBe(REDACTION_PLACEHOLDER);
    expect(out.retireSecret).toBe(REDACTION_PLACEHOLDER);
    expect(out.pairingCode).toBe(REDACTION_PLACEHOLDER);
    expect(out.pairingCandidates).toBe(REDACTION_PLACEHOLDER);
    expect(out.pairingPick).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts a sign-up's Email Verification API token and the nonce secret that binds it", () => {
    const input = {
      email: "ada@example.com",
      emailVerificationToken: "eyJhbGciOiJFZDI1NTE5In0.e30.c2ln~eyJhbGciOiJFZDI1NTE5In0.e30.c2ln",
      nonceSecret: "n".repeat(75),
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.emailVerificationToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.nonceSecret).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts the Authorization header", () => {
    const input = {
      url: "/graph/internal/connections",
      headers: { authorization: "ARC eyJ..." },
    };
    const out = redact(input) as { url: string; headers: { authorization: string } };
    expect(out.url).toBe("/graph/internal/connections");
    expect(out.headers.authorization).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts recovery codes (Copenhagen Book M2) in both camelCase and snake_case", () => {
    const input = {
      accountId: "acc_123",
      recoveryCode: "abcd-1234-5678-ef00",
      recovery_code: "abcd-1234-5678-ef00",
      recoveryCodes: ["abcd-1234-5678-ef00"],
      recovery_codes: ["abcd-1234-5678-ef00"],
      codeHash: "ab".repeat(32),
      code_hash: "ab".repeat(32),
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.accountId).toBe(REDACTION_PLACEHOLDER);
    expect(out.recoveryCode).toBe(REDACTION_PLACEHOLDER);
    expect(out.recovery_code).toBe(REDACTION_PLACEHOLDER);
    expect(out.recoveryCodes).toBe(REDACTION_PLACEHOLDER);
    expect(out.recovery_codes).toBe(REDACTION_PLACEHOLDER);
    expect(out.codeHash).toBe(REDACTION_PLACEHOLDER);
    expect(out.code_hash).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts a cire unlock code, the body field an owner redeems one with", () => {
    const out = redact({ weddingId: "wed_1", unlockCode: "3f9a-0c1e-b7d2-48aa" }) as Record<
      string,
      unknown
    >;
    expect(out.weddingId).toBe("wed_1");
    expect(out.unlockCode).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts the email transports' bearer credentials wherever a config object is logged", () => {
    const out = redact({
      problem: "email disabled",
      config: { apiKey: "re_live_secret", fromAddress: "hello@example.test" },
      cloudflare: { accountId: "acct", apiToken: "cf_secret" },
    }) as {
      problem: string;
      config: Record<string, unknown>;
      cloudflare: Record<string, unknown>;
    };
    expect(out.problem).toBe("email disabled");
    expect(out.config.apiKey).toBe(REDACTION_PLACEHOLDER);
    expect(out.config.fromAddress).toBe("hello@example.test");
    expect(out.cloudflare.apiToken).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts WebAuthn assertion bodies", () => {
    const input = {
      identifier: "u_123",
      assertion: { id: "...", response: { signature: "..." } },
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.identifier).toBe("u_123");
    expect(out.assertion).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts ARC private key handles", () => {
    const input = {
      iss: "pulse-api",
      privateKey: "<CryptoKey>",
      private_key: "<jwk-string>",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.iss).toBe("pulse-api");
    expect(out.privateKey).toBe(REDACTION_PLACEHOLDER);
    expect(out.private_key).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts accountId to prevent multi-profile correlation", () => {
    const input = {
      profileId: "usr_123",
      accountId: "acc_456",
      account_id: "acc_456",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.profileId).toBe("usr_123");
    expect(out.accountId).toBe(REDACTION_PLACEHOLDER);
    expect(out.account_id).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts session familyId to prevent cross-rotation correlation", () => {
    const input = {
      sessionId: "abc123",
      familyId: "sfam_xyz",
      family_id: "sfam_xyz",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.sessionId).toBe("abc123");
    expect(out.familyId).toBe(REDACTION_PLACEHOLDER);
    expect(out.family_id).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts user PII (email, handle, displayName) but keeps profileId", () => {
    const input = {
      profileId: "u_123",
      email: "alice@example.com",
      handle: "alice",
      displayName: "Alice Smith",
      display_name: "Alice Smith",
      createdAtTs: 1234567890,
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.profileId).toBe("u_123");
    expect(out.email).toBe(REDACTION_PLACEHOLDER);
    expect(out.handle).toBe(REDACTION_PLACEHOLDER);
    expect(out.displayName).toBe(REDACTION_PLACEHOLDER);
    expect(out.display_name).toBe(REDACTION_PLACEHOLDER);
    expect(out.createdAtTs).toBe(1234567890);
  });

  it("redacts what a support ticket holds about a person, and the owner's own address", () => {
    const input = {
      page: "guests",
      replyTo: "ada@example.com",
      reply_to: "ada@example.com",
      operatorEmail: "owner@example.com",
      subjectName: "Ada & Grace",
      subject_name: "Ada & Grace",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.page).toBe("guests");
    for (const key of ["replyTo", "reply_to", "operatorEmail", "subjectName", "subject_name"]) {
      expect(out[key], `key "${key}" was not redacted`).toBe(REDACTION_PLACEHOLDER);
    }
  });

  it("redacts nested object fields", () => {
    const input = {
      user: {
        id: "u_123",
        email: "alice@example.com",
        profile: {
          handle: "alice",
        },
      },
    };
    const out = redact(input) as {
      user: { id: string; email: string; profile: { handle: string } };
    };
    expect(out.user.id).toBe("u_123");
    expect(out.user.email).toBe(REDACTION_PLACEHOLDER);
    expect(out.user.profile.handle).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts inside arrays", () => {
    const input = [
      { id: "u_1", email: "a@example.com" },
      { id: "u_2", email: "b@example.com" },
    ];
    const out = redact(input) as Array<{ id: string; email: string }>;
    expect(out[0]?.id).toBe("u_1");
    expect(out[0]?.email).toBe(REDACTION_PLACEHOLDER);
    expect(out[1]?.id).toBe("u_2");
    expect(out[1]?.email).toBe(REDACTION_PLACEHOLDER);
  });

  it("is case-insensitive on keys", () => {
    const input = {
      Email: "alice@example.com",
      EMAIL: "alice@example.com",
      AccessToken: "eyJ...",
      ACCESS_TOKEN: "eyJ...",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.Email).toBe(REDACTION_PLACEHOLDER);
    expect(out.EMAIL).toBe(REDACTION_PLACEHOLDER);
    expect(out.AccessToken).toBe(REDACTION_PLACEHOLDER);
    expect(out.ACCESS_TOKEN).toBe(REDACTION_PLACEHOLDER);
  });

  it("preserves Date values", () => {
    // oxlint-disable-next-line house/no-date -- redact takes a Date
    const now = new Date();
    const input = { createdAt: now, email: "a@b.com" };
    const out = redact(input) as { createdAt: Date; email: string };
    expect(out.createdAt).toBe(now);
    expect(out.email).toBe(REDACTION_PLACEHOLDER);
  });

  it("redacts fields on Error instances", () => {
    class CustomError extends Error {
      public readonly email: string;
      public readonly profileId: string;
      constructor(email: string, profileId: string) {
        super("something broke");
        this.email = email;
        this.profileId = profileId;
      }
    }
    const err = new CustomError("alice@example.com", "u_123");
    const out = redact(err) as {
      name: string;
      message: string;
      email: string;
      profileId: string;
    };
    expect(out.name).toBe("Error");
    expect(out.message).toBe("something broke");
    expect(out.email).toBe(REDACTION_PLACEHOLDER);
    expect(out.profileId).toBe("u_123");
  });

  it("returns a real Error with the original stack, not a record of its fields", () => {
    const err = new TypeError("bad input") as TypeError & { email?: string };
    err.email = "alice@example.com";

    const out = redact(err);

    expect(out).toBeInstanceOf(Error);
    const asError = out as TypeError & { email?: string };
    expect(asError.name).toBe("TypeError");
    expect(asError.message).toBe("bad input");
    expect(asError.stack).toBe(err.stack);
    expect(asError.email).toBe(REDACTION_PLACEHOLDER);
    expect(Object.keys(asError)).toEqual(["email"]);
  });

  describe("cyclic input", () => {
    it("marks a self-referential object instead of throwing", () => {
      const a: { self?: unknown; email?: string } = { email: "alice@example.com" };
      a.self = a;
      const out = redact(a) as Record<string, unknown>;
      expect(out.self).toBe(CIRCULAR_PLACEHOLDER);
      expect(out.email).toBe(REDACTION_PLACEHOLDER);
    });

    it("marks a cycle reached through an array", () => {
      const a: { items: unknown[] } = { items: [] };
      a.items.push(a);
      const out = redact(a) as { items: unknown[] };
      expect(out.items[0]).toBe(CIRCULAR_PLACEHOLDER);
    });

    it("survives a looping Error cause chain — the logger case that motivated this", () => {
      const err = new Error("boom") as Error & { cause?: unknown };
      err.cause = err;
      const out = redact(err) as Error & { cause?: unknown };
      expect(out).toBeInstanceOf(Error);
      expect(out.cause).toBe(CIRCULAR_PLACEHOLDER);
    });
  });

  it("does not mutate input", () => {
    const input = { email: "alice@example.com", profileId: "u_1" };
    const snapshot = { ...input };
    redact(input);
    expect(input).toEqual(snapshot);
  });

  it("redacts step-up tokens and session-metadata keys", () => {
    const input = {
      stepUpToken: "eyJ...",
      step_up_token: "eyJ...",
      ipHash: "abcdef",
      ip_hash: "abcdef",
      uaLabel: "Firefox on macOS",
      ua_label: "Firefox on macOS",
    };
    const out = redact(input) as Record<string, unknown>;
    for (const k of Object.keys(input)) {
      expect(out[k], `key "${k}" was not redacted`).toBe(REDACTION_PLACEHOLDER);
    }
  });

  it("redacts cire & pulse session/tx/removal cookies (host-prefixed and unprefixed) and cire guest PII", () => {
    const input = {
      weddingId: "wed_123",
      "__Host-cire_session": "ses_raw_256bit",
      cire_session: "ses_raw_256bit",
      "__Host-cire_org_session": "org_raw_256bit",
      cire_org_session: "org_raw_256bit",
      "__Host-cire_oidc_tx": "tx.hmac",
      cire_oidc_tx: "tx.hmac",
      "__Host-cire_removal": "rem_tok",
      cire_removal: "rem_tok",
      "__Host-pulse_web_session": "pws_raw_256bit",
      pulse_web_session: "pws_raw_256bit",
      "__Host-pulse_oidc_tx": "ptx.hmac",
      pulse_oidc_tx: "ptx.hmac",
      firstName: "Ivy",
      first_name: "Ivy",
      lastName: "Sharma",
      last_name: "Sharma",
      familyName: "Sharma",
      family_name: "Sharma",
      publicId: "SHARMA-IVY-QM42",
      public_id: "SHARMA-IVY-QM42",
      dietary: "coeliac, no nuts",
      dietaryPresets: "gluten,nuts",
      dietary_presets: "halal,shellfish",
      textValue: "I have a nut allergy",
      text_value: "I have a nut allergy",
      sharedEvents: '[{"date":"2027-03-06","name":"Nikah"}]',
      shared_events: '[{"date":"2027-03-06","name":"Nikah"}]',
      sharedArea: "Bowral",
      shared_area: "Bowral",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.weddingId).toBe("wed_123");
    for (const k of Object.keys(input)) {
      if (k === "weddingId") continue;
      expect(out[k], `key "${k}" was not redacted`).toBe(REDACTION_PLACEHOLDER);
    }
  });

  it("redacts the linked OSN account id but not the (loggable) profile id", () => {
    const input = {
      osnAccountId: "acc_osn_789",
      osn_account_id: "acc_osn_789",
      osnProfileId: "usr_abc",
      guestId: "gst_1",
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.osnAccountId).toBe(REDACTION_PLACEHOLDER);
    expect(out.osn_account_id).toBe(REDACTION_PLACEHOLDER);
    expect(out.osnProfileId).toBe("usr_abc");
    expect(out.guestId).toBe("gst_1");
  });

  it("redacts the billing provider's secrets and the Stripe customer fields an invoice, a Checkout session or a customer carries", () => {
    const input = {
      config: {
        secretKey: "sk_live_x",
        webhookSecret: "whsec_x",
        apiBase: "https://api.stripe.com",
      },
      invoice: {
        id: "in_1",
        status: "paid",
        customer_address: { line1: "1 Test St", country: "AU" },
        customer_email: "billing@example.test",
        customer_name: "Example Pty Ltd",
        customer_phone: "+61400000000",
        customer_shipping: { name: "Example" },
        customer_tax_ids: [{ type: "au_abn", value: "12345678901" }],
      },
      session: {
        id: "cs_1",
        mode: "subscription",
        customer_details: { name: "Jo Example", phone: "+61400000000", email: "jo@example.test" },
      },
      customer: { id: "cus_1", address: { country: "AU" }, tax_ids: { data: [] } },
    };
    const out = redact(input) as {
      config: Record<string, unknown>;
      invoice: Record<string, unknown>;
      session: Record<string, unknown>;
      customer: Record<string, unknown>;
    };
    expect([out.config.secretKey, out.config.webhookSecret, out.config.apiBase]).toEqual([
      REDACTION_PLACEHOLDER,
      REDACTION_PLACEHOLDER,
      "https://api.stripe.com",
    ]);
    for (const key of [
      "customer_address",
      "customer_email",
      "customer_name",
      "customer_phone",
      "customer_shipping",
      "customer_tax_ids",
    ]) {
      expect(out.invoice[key], `${key} was not redacted`).toBe(REDACTION_PLACEHOLDER);
    }
    expect([out.invoice.id, out.invoice.status]).toEqual(["in_1", "paid"]);
    expect([out.session.id, out.session.mode, out.session.customer_details]).toEqual([
      "cs_1",
      "subscription",
      REDACTION_PLACEHOLDER,
    ]);
    expect([out.customer.id, out.customer.address, out.customer.tax_ids]).toEqual([
      "cus_1",
      REDACTION_PLACEHOLDER,
      REDACTION_PLACEHOLDER,
    ]);
  });

  it("every entry in REDACT_KEYS is actually redacted", () => {
    expect(REDACT_KEYS.size).toBeGreaterThan(0);
    for (const key of REDACT_KEYS) {
      const input = { [key]: "sensitive-value" };
      const out = redact(input) as Record<string, unknown>;
      expect(out[key], `key "${key}" was not redacted`).toBe(REDACTION_PLACEHOLDER);
    }
  });

  it("no longer scrubs keys that do not correspond to real fields", () => {
    const input = {
      password: "hunter2",
      passwordHash: "hash",
      otp: "000000",
      otpCode: "000000",
      jwt: "eyJ...",
      sessionToken: "tok",
      ciphertext: "aGVsbG8=",
      plaintext: "hello",
      ratchetKey: "k",
      senderKey: "k",
      identityKey: "k",
      messageBody: "hi",
      signalEnvelope: "env",
      prekey: "pk",
      fullName: "Alice Smith",
      legalName: "Alice Smith",
      dob: "1990-01-01",
      phone: "+15551234567",
      ssn: "000-00-0000",
      taxId: "TAX",
    };
    const out = redact(input) as Record<string, string>;
    for (const [k, v] of Object.entries(input)) {
      expect(out[k], `${k} should pass through unchanged`).toBe(v);
    }
  });

  it("deny-list contains the documented set of keys (and only that set)", () => {
    const expected = [
      "authorization",
      "cookie",
      "__host-osn_session",
      "osn_session",
      "accesstoken",
      "access_token",
      "refreshtoken",
      "refresh_token",
      "idtoken",
      "id_token",
      "enrollmenttoken",
      "enrollment_token",
      "recoverycode",
      "recovery_code",
      "recoverycodes",
      "recovery_codes",
      "codehash",
      "code_hash",
      "unlockcode",
      "apikey",
      "apitoken",
      "stepuptoken",
      "step_up_token",
      "totpsecret",
      "totp_secret",
      "otpauthuri",
      "otpauth_uri",
      "secretciphertext",
      "secret_ciphertext",
      "iphash",
      "ip_hash",
      "ualabel",
      "ua_label",
      "securityeventid",
      "security_event_id",
      "assertion",
      "attestation",
      "passkeylabel",
      "passkey_label",
      "cdlsecret",
      "cdl_secret",
      "linksecret",
      "claimsecret",
      "retiresecret",
      "pairingcode",
      "pairingcandidates",
      "pairingpick",
      "emailverificationtoken",
      "noncesecret",
      "privatekey",
      "private_key",
      "accountid",
      "account_id",
      "familyid",
      "family_id",
      "email",
      "handle",
      "displayname",
      "display_name",
      "__host-cire_session",
      "cire_session",
      "__host-cire_org_session",
      "cire_org_session",
      "__host-cire_oidc_tx",
      "cire_oidc_tx",
      "__host-cire_removal",
      "cire_removal",
      "__host-pulse_web_session",
      "pulse_web_session",
      "__host-pulse_oidc_tx",
      "pulse_oidc_tx",
      "firstname",
      "first_name",
      "lastname",
      "last_name",
      "familyname",
      "family_name",
      "publicid",
      "public_id",
      "dietary",
      "dietary_presets",
      "dietarypresets",
      "textvalue",
      "text_value",
      "osnaccountid",
      "osn_account_id",
      "replyto",
      "reply_to",
      "operatoremail",
      "subjectname",
      "subject_name",
      "secretkey",
      "webhooksecret",
      "anthropickey",
      "walletid",
      "wallet_id",
      "customer_details",
      "customer_address",
      "customer_email",
      "customer_name",
      "customer_phone",
      "customer_shipping",
      "customer_tax_ids",
      "address",
      "tax_ids",
      "sharedevents",
      "shared_events",
      "sharedarea",
      "shared_area",
    ].toSorted();
    expect([...REDACT_KEYS].toSorted()).toEqual(expected);
  });
});
