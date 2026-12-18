import { createHash } from "node:crypto";

import { it, expect, describe } from "@effect/vitest";
import { handleHolds, passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { EmailError, EmailService, makeLogEmailLive } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { Deferred, Effect, Layer, Logger, References } from "effect";
import { afterEach, beforeAll, vi } from "vitest";

import { now, toDbDate, toEpochSeconds, duration } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { createAuthService } from "../../src/services/auth";
import * as authConstants from "../../src/services/auth/constants";
import { createServerMac } from "../../src/services/auth/server-mac";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { createOrganisationService } from "../../src/services/organisation";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithSqlite,
} from "../helpers/db";
import { registerWithPasskey, signUpCaller } from "../helpers/passkey-row";
import { latestLinkTo, registerThroughService } from "../helpers/registration";

function makeAuth() {
  const email = makeLogEmailLive();
  const svc = createAuthService(config);
  const layer = Layer.merge(createTestLayer(), email.layer);
  return { svc, recorded: () => email.recorded(), layer };
}

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;
const orgs = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

describe("registerProfile", () => {
  it.effect("creates a new user with usr_ prefix and correct fields", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("alice@example.com", "alice", "Alice");
      expect(profile.id).toMatch(/^usr_/);
      expect(profile.email).toBe("alice@example.com");
      expect(profile.handle).toBe("alice");
      expect(profile.displayName).toBe("Alice");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("creates user without displayName", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("bob@example.com", "bob");
      expect(profile.handle).toBe("bob");
      expect(profile.displayName).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails if email already registered", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("carol@example.com", "carol");
      const error = yield* Effect.flip(auth.registerProfile("carol@example.com", "carol2"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Email already registered");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("stores and returns the email in lower case", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("Reg-Case@Example.COM", "regcase");
      expect(profile.email).toBe("reg-case@example.com");
      expect(yield* auth.findProfileByEmail("reg-case@example.com")).toMatchObject({
        id: profile.id,
        email: "reg-case@example.com",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refuses an email that differs from a registered one only in case", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("reg-twin@example.com", "regtwin");
      const error = yield* Effect.flip(auth.registerProfile("REG-Twin@example.com", "regtwin2"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Email already registered");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails if handle already taken", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("dan@example.com", "dan");
      const error = yield* Effect.flip(auth.registerProfile("dan2@example.com", "dan"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Handle already taken");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails if an organisation has the handle", () =>
    Effect.gen(function* () {
      const dan = yield* auth.registerProfile("dan@example.com", "dan");
      yield* orgs.createOrganisation(dan.id, "danorg", "Dan Org");
      const error = yield* Effect.flip(auth.registerProfile("dan2@example.com", "danorg"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Handle already taken");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refuses a handle in the form a soft delete gives a profile", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        auth.registerProfile("dan@example.com", "deleted_0123456789ab"),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Handle is reserved");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "reports the email collision when email and handle collide with different accounts",
    () =>
      Effect.gen(function* () {
        yield* auth.registerProfile("alice@example.com", "alice");
        yield* auth.registerProfile("bob@example.com", "bob");
        const error = yield* Effect.flip(auth.registerProfile("alice@example.com", "bob"));
        expect(error._tag).toBe("AuthError");
        expect(error.message).toContain("Email already registered");
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with invalid email format", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.registerProfile("not-an-email", "myhandle"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with an email longer than 255 characters", () =>
    Effect.gen(function* () {
      const tooLong = `${"a".repeat(244)}@example.com`;
      const error = yield* Effect.flip(auth.registerProfile(tooLong, "myhandle"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("accepts an email of exactly 255 characters", () =>
    Effect.gen(function* () {
      const atLimit = `${"a".repeat(243)}@example.com`;
      const user = yield* auth.registerProfile(atLimit, "limithandle");
      expect(user.handle).toBe("limithandle");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with invalid handle format (uppercase)", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.registerProfile("eve@example.com", "Eve"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with invalid handle format (too long)", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.registerProfile("frank@example.com", "a".repeat(31)));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("checkHandle", () => {
  it.effect("returns available:true for a free handle", () =>
    Effect.gen(function* () {
      const result = yield* auth.checkHandle("freehandle");
      expect(result.available).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns available:false for a taken handle", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("grace@example.com", "grace");
      const result = yield* auth.checkHandle("grace");
      expect(result.available).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns available:false for a reserved handle", () =>
    Effect.gen(function* () {
      const result = yield* auth.checkHandle("admin");
      expect(result.available).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns available:false for an organisation's handle", () =>
    Effect.gen(function* () {
      const grace = yield* auth.registerProfile("grace@example.com", "grace");
      yield* orgs.createOrganisation(grace.id, "graceorg", "Grace Org");
      expect(yield* auth.checkHandle("graceorg")).toEqual({ available: false });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns available:false for a handle in the form a soft delete gives", () =>
    Effect.gen(function* () {
      expect(yield* auth.checkHandle("deleted_0123456789ab")).toEqual({ available: false });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns available:false for the dev-login principal's handles", () =>
    Effect.gen(function* () {
      for (const handle of ["dev_bootstrap", "dev_bootstrap_org"]) {
        expect((yield* auth.checkHandle(handle)).available).toBe(false);
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with ValidationError for invalid format", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.checkHandle("INVALID!"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("sign-up through the emailed link", () => {
  it.effect("creates the account for the tab that began, with a session", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const result = yield* registerThroughService(
        svc,
        recorded,
        "verify@example.com",
        "verifyme",
        { displayName: "Verify Me" },
      );
      expect(result.profileId).toMatch(/^usr_/);
      expect(result.handle).toBe("verifyme");
      expect(result.email).toBe("verify@example.com");
      expect(result.displayName).toBe("Verify Me");
      expect(result.accessToken.length).toBeGreaterThan(0);
      expect(result.refreshToken.length).toBeGreaterThan(0);
      expect(result.expiresIn).toBeGreaterThan(0);

      const found = yield* svc.findProfileByEmail("verify@example.com");
      expect(found?.handle).toBe("verifyme");
      expect(found?.displayName).toBe("Verify Me");
    }).pipe(Effect.provide(layer));
  });

  it.effect("email is normalised to lowercase across the pipeline", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const result = yield* registerThroughService(
        svc,
        recorded,
        "MixedCase@Example.com",
        "mixedcase",
      );
      expect(result.email).toBe("mixedcase@example.com");
      const a = yield* svc.findProfileByEmail("mixedcase@example.com");
      expect(a?.id).toBe(result.profileId);
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not create the user before the link is confirmed and claimed", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("pending@example.com", "pendinguser", "1990-01-01"),
      );
      const link = latestLinkTo(recorded(), "pending@example.com")!;
      yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });

      expect(yield* svc.findProfileByEmail("pending@example.com")).toBeNull();
      expect((yield* svc.checkHandle("pendinguser")).available).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects begin with ValidationError on bad email", () => {
    const { svc, layer } = makeAuth();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        svc.beginRegistration("not-an-email", "okhandle", "1990-01-01"),
      );
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects begin with ValidationError on bad handle format", () => {
    const { svc, layer } = makeAuth();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        svc.beginRegistration("ok@example.com", "Bad Handle!", "1990-01-01"),
      );
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects begin with AuthError on a reserved handle", () => {
    const { svc, layer } = makeAuth();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        svc.beginRegistration("ok@example.com", "admin", "1990-01-01"),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("reserved");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects begin with AuthError on a handle in the form a soft delete gives", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        svc.beginRegistration("ok@example.com", "deleted_0123456789ab", "1990-01-01"),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Handle is reserved");
      expect(recorded()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("begin mails nothing when an organisation has the handle", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const first = yield* svc.registerProfile("first@example.com", "first");
      yield* orgs.createOrganisation(first.id, "firstorg", "First Org");
      const result = yield* settle(
        svc.beginRegistration("second@example.com", "firstorg", "1990-01-01"),
      );
      expect(result.requestId).toMatch(/^signup_/);
      expect(recorded()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("COPPA: begin rejects an under-13 birthdate with AgeRestrictionError", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const tenYearsAgo = toDbDate(now());
      tenYearsAgo.setUTCFullYear(tenYearsAgo.getUTCFullYear() - 10);
      const dob = tenYearsAgo.toISOString().slice(0, 10);
      const error = yield* Effect.flip(
        svc.beginRegistration("child@example.com", "childuser", dob),
      );
      expect(error._tag).toBe("AgeRestrictionError");
      expect(recorded()).toEqual([]);
      const found = yield* svc.findProfileByEmail("child@example.com");
      expect(found).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("COPPA: begin accepts a birthdate exactly on the 13th birthday", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const thirteenToday = toDbDate(now());
      thirteenToday.setUTCFullYear(thirteenToday.getUTCFullYear() - 13);
      const dob = thirteenToday.toISOString().slice(0, 10);
      const result = yield* settle(svc.beginRegistration("teen@example.com", "teenuser", dob));
      expect(result.requestId).toMatch(/^signup_/);
      expect(latestLinkTo(recorded(), "teen@example.com")).not.toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("COPPA: rejects when the 13th birthday has not yet occurred this year", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      const d = toDbDate(now());
      d.setUTCFullYear(d.getUTCFullYear() - 13);
      d.setUTCDate(d.getUTCDate() + 2);
      const dob = d.toISOString().slice(0, 10);
      const error = yield* Effect.flip(
        svc.beginRegistration("almost13@example.com", "almost13", dob),
      );
      expect(error._tag).toBe("AgeRestrictionError");
      expect(recorded()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("COPPA: begin rejects a malformed birthdate with ValidationError", () => {
    const { svc, layer } = makeAuth();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        svc.beginRegistration("bad@example.com", "baddob", "2021-02-30"),
      );
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(layer));
  });

  describe("COPPA on a fixed clock", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const at = (iso: string) => vi.setSystemTime(Temporal.Instant.from(iso).epochMilliseconds);

    for (const [when, birthdate, handle] of [
      ["2025-02-28T12:00:00Z", "2012-02-29", "leapday12"],
      ["2026-06-14T23:59:59Z", "2013-06-15", "daybefore13"],
    ] as const) {
      it.effect(`begin refuses ${birthdate} as under 13 at ${when}`, () => {
        const { svc, recorded, layer } = makeAuth();
        return Effect.gen(function* () {
          at(when);
          const error = yield* Effect.flip(
            svc.beginRegistration(`${handle}@example.com`, handle, birthdate),
          );
          expect(error._tag).toBe("AgeRestrictionError");
          expect(recorded()).toEqual([]);
        }).pipe(Effect.provide(layer));
      });
    }

    for (const [when, birthdate, handle] of [
      ["2025-03-01T00:00:00Z", "2012-02-29", "leapday13"],
      ["2026-06-14T23:59:59Z", "2013-06-14", "dayof13"],
    ] as const) {
      it.effect(`begin accepts ${birthdate} as 13 at ${when}`, () => {
        const { svc, recorded, layer } = makeAuth();
        return Effect.gen(function* () {
          at(when);
          const result = yield* settle(
            svc.beginRegistration(`${handle}@example.com`, handle, birthdate),
          );
          expect(result.requestId).toMatch(/^signup_/);
          expect(latestLinkTo(recorded(), `${handle}@example.com`)).not.toBeNull();
        }).pipe(Effect.provide(layer));
      });
    }

    it.effect("begin refuses a birthdate after today, UTC, as malformed", () => {
      const { svc, layer } = makeAuth();
      return Effect.gen(function* () {
        at("2026-06-14T23:59:59Z");
        const error = yield* Effect.flip(
          svc.beginRegistration("tomorrow@example.com", "tomorrow", "2026-06-15"),
        );
        expect(error._tag).toBe("ValidationError");
      }).pipe(Effect.provide(layer));
    });
  });

  it.effect("begin mails nothing when the handle is already taken", () => {
    const { svc, recorded, layer } = makeAuth();
    return Effect.gen(function* () {
      yield* svc.registerProfile("first@example.com", "duphandle");
      const result = yield* settle(
        svc.beginRegistration("second@example.com", "duphandle", "1990-01-01"),
      );
      expect(result.requestId).toMatch(/^signup_/);
      expect(recorded()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "a second begin for a live sign-up mails nothing, and the first link still finishes it",
    () => {
      const { svc, recorded, layer } = makeAuth();
      return Effect.gen(function* () {
        const first = yield* settle(
          svc.beginRegistration("dup@example.com", "dupuser", "1990-01-01"),
        );
        const link = latestLinkTo(recorded(), "dup@example.com")!;
        yield* settle(svc.beginRegistration("dup@example.com", "differenthandle", "1990-01-01"));
        expect(recorded()).toHaveLength(1);

        yield* svc.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: first.pairingCode,
        });
        const done = yield* settle(svc.registrationStatus(first.requestId, first.claimSecret));
        expect(done.status === "complete" && done.handle).toBe("dupuser");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("stores no pairing number and no candidates: only a keyed digest of the number", () => {
    const stores = createDefaultCeremonyStores();
    const svc = createAuthService({ ...config, ceremonyStores: stores });
    const email = makeLogEmailLive();
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("stored@example.com", "storeduser", "1990-01-01"),
      );
      const entry = yield* Effect.promise(() => stores.emailLinks.get(begun.requestId));
      expect(Object.keys(entry!).toSorted()).toEqual(
        [
          "claimSecretHash",
          "retireSecretHash",
          "expiresAt",
          "flow",
          "mailSecretHashes",
          "pairingHash",
          "signUp",
          "status",
          "subject",
          "v",
        ].toSorted(),
      );
      expect(entry!.signUp).toEqual({
        email: "stored@example.com",
        handle: "storeduser",
        displayName: null,
      });
      const stored = JSON.stringify(entry);
      const withoutDigests = JSON.stringify(entry, (key, value) =>
        key === "expiresAt" || (typeof value === "string" && /^[a-f0-9]{64}$/.test(value))
          ? undefined
          : value,
      );
      expect(withoutDigests).not.toContain("1990");
      const serverMac = createServerMac(config.sessionIpPepper);
      for (const candidate of serverMac.pairingCandidates(begun.requestId, 5)) {
        expect(stored).not.toContain(`"${candidate}"`);
      }
      expect(stored).not.toContain(`"${begun.pairingCode}"`);
      expect(entry!.pairingHash).toMatch(/^[a-f0-9]{64}$/);
      const unkeyed = (value: string) => createHash("sha256").update(value).digest("hex");
      expect(entry!.pairingHash).not.toBe(unkeyed(`${begun.requestId}\0${begun.pairingCode}`));
      expect(entry!.pairingHash).not.toBe(unkeyed(begun.pairingCode));
      expect(stored).not.toContain(begun.claimSecret);
      expect(stored).not.toContain(begun.retireSecret);
      expect(entry!.retireSecretHash).toBe(unkeyed(begun.retireSecret));
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
  });

  it.effect(
    "retires nothing, and answers as a wrong secret, for a stored request with no retire digest",
    () => {
      const stores = createDefaultCeremonyStores();
      const svc = createAuthService({ ...config, ceremonyStores: stores });
      const email = makeLogEmailLive();
      return Effect.gen(function* () {
        const begun = yield* settle(
          svc.beginRegistration("noretire@example.com", "noretire", "1990-01-01"),
        );
        const entry = (yield* Effect.promise(() => stores.emailLinks.get(begun.requestId)))!;
        const { retireSecretHash: _dropped, ...withoutDigest } = entry;
        yield* Effect.promise(() =>
          stores.emailLinks.set(begun.requestId, withoutDigest, duration({ minutes: 10 })),
        );

        const again = yield* settle(
          svc.beginRegistration("noretire@example.com", "noretire", "1990-01-01", undefined, {
            requestId: begun.requestId,
            retireSecret: begun.retireSecret,
          }),
        );
        expect(again.requestId).not.toBe(begun.requestId);
        expect((yield* Effect.promise(() => stores.emailLinks.get(begun.requestId)))?.status).toBe(
          "pending",
        );
        expect(email.recorded().filter((m) => m.to === "noretire@example.com")).toHaveLength(1);
      }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
    },
  );

  it.effect("refuses a stored request that carries no pairing digest", () => {
    const stores = createDefaultCeremonyStores();
    const svc = createAuthService({ ...config, ceremonyStores: stores });
    const email = makeLogEmailLive();
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("nodigest@example.com", "nodigest", "1990-01-01"),
      );
      const link = latestLinkTo(email.recorded(), "nodigest@example.com")!;
      const entry = (yield* Effect.promise(() => stores.emailLinks.get(begun.requestId)))!;
      const { pairingHash: _dropped, ...withoutDigest } = entry;
      yield* Effect.promise(() =>
        stores.emailLinks.set(
          begun.requestId,
          withoutDigest as typeof entry,
          duration({ minutes: 10 }),
        ),
      );

      const answer = yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      expect(answer).toBe("expired");
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
  });

  it.effect("a handle taken while the person waited answers conflict and frees the address", () => {
    const stores = createDefaultCeremonyStores();
    const svc = createAuthService({ ...config, ceremonyStores: stores });
    const email = makeLogEmailLive();
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("toctou@example.com", "toctouuser", "1990-01-01"),
      );
      const link = latestLinkTo(email.recorded(), "toctou@example.com")!;
      yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      yield* svc.registerProfile("someone-else@example.com", "toctouuser");

      const done = yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret));
      expect(done).toEqual({ status: "conflict" });
      expect(
        yield* Effect.promise(() => stores.pendingRegistrations.get("toctou@example.com")),
      ).toBeNull();
      expect(yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret))).toEqual({
        status: "expired",
      });
      expect(yield* svc.findProfileByEmail("toctou@example.com")).toBeNull();
      expect((yield* svc.findProfileByHandle("toctouuser"))?.email).toBe(
        "someone-else@example.com",
      );
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
  });

  const finishAfter = (
    address: string,
    handle: string,
    takeHandle: (
      svc: ReturnType<typeof createAuthService>,
    ) => Effect.Effect<unknown, unknown, Db | EmailService>,
  ) => {
    const { layer, sqlite, email } = createTestLayerWithSqlite();
    const svc = createAuthService(config);
    const count = (query: string, value: string) =>
      (sqlite.query(query).get(value) as { n: number }).n;
    return Effect.gen(function* () {
      const begun = yield* settle(svc.beginRegistration(address, handle, "1990-01-01"));
      const link = latestLinkTo(email.recorded(), address)!;
      yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      yield* takeHandle(svc);

      const done = yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret));
      return {
        done,
        accounts: count("SELECT count(*) AS n FROM accounts WHERE email = ?", address),
        profiles: count("SELECT count(*) AS n FROM users WHERE handle = ?", handle),
      };
    }).pipe(Effect.provide(layer));
  };

  it.effect("a handle held while the person waited answers conflict and writes nothing", () =>
    Effect.gen(function* () {
      const outcome = yield* finishAfter("heldwait@example.com", "heldwait", (svc) =>
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.promise(() =>
            db.insert(handleHolds).values({
              handle: svc.heldHandleDigest("heldwait"),
              accountId: null,
              releaseAt: toEpochSeconds(now()) + 86_400,
              createdAt: toEpochSeconds(now()),
            }),
          );
        }),
      );
      expect(outcome).toEqual({ done: { status: "conflict" }, accounts: 0, profiles: 0 });
    }),
  );

  it.effect(
    "a sign-up begun on a handle reserved since answers conflict and writes nothing",
    () => {
      const notYetReserved = vi.spyOn(authConstants, "isReservedHandle").mockReturnValue(false);
      return Effect.gen(function* () {
        const outcome = yield* finishAfter("parked@example.com", "deleted_0123456789ab", () =>
          Effect.sync(() => notYetReserved.mockRestore()),
        );
        expect(outcome).toEqual({ done: { status: "conflict" }, accounts: 0, profiles: 0 });
      }).pipe(Effect.ensuring(Effect.sync(() => notYetReserved.mockRestore())));
    },
  );

  it.effect(
    "a handle an organisation took while the person waited answers conflict and writes nothing",
    () =>
      Effect.gen(function* () {
        const outcome = yield* finishAfter("orgwait@example.com", "orgwait", (svc) =>
          Effect.gen(function* () {
            const owner = yield* svc.registerProfile("org-owner@example.com", "orgowner");
            yield* orgs.createOrganisation(owner.id, "orgwait", "Org Wait");
          }),
        );
        expect(outcome).toEqual({ done: { status: "conflict" }, accounts: 0, profiles: 0 });
      }),
  );

  it.effect("a claim an earlier poll committed still finishes once the handle is held", () => {
    const { layer, sqlite, email } = createTestLayerWithSqlite();
    const svc = createAuthService(config);
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("committed@example.com", "committed", "1990-01-01"),
      );
      const link = latestLinkTo(email.recorded(), "committed@example.com")!;
      yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      sqlite.run(`
        CREATE TRIGGER report_users_insert_committed AFTER INSERT ON users
        BEGIN SELECT RAISE(FAIL, 'D1_ERROR: Network connection lost.'); END;
      `);
      const failed = yield* Effect.flip(
        settle(svc.registrationStatus(begun.requestId, begun.claimSecret)),
      );
      sqlite.run("DROP TRIGGER report_users_insert_committed");
      expect(failed._tag).toBe("DatabaseError");
      const profile = yield* svc.findProfileByEmail("committed@example.com");
      sqlite.run(
        "INSERT INTO handle_holds (handle, account_id, release_at, created_at) VALUES (?, NULL, ?, 0)",
        [svc.heldHandleDigest("committed"), toEpochSeconds(now()) + 86_400],
      );

      const done = yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret));
      expect(done.status === "complete" && done.profileId).toBe(profile?.id);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "a database fault after the claim answers DatabaseError, and the next poll finishes",
    () => {
      const email = makeLogEmailLive();
      const { layer: dbLayer, sqlite } = createTestLayerWithSqlite();
      const layer = Layer.merge(dbLayer, email.layer);
      const svc = createAuthService(config);
      return Effect.gen(function* () {
        const begun = yield* settle(
          svc.beginRegistration("regfault@example.com", "regfaultuser", "1990-01-01"),
        );
        const link = latestLinkTo(email.recorded(), "regfault@example.com")!;
        yield* svc.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: begun.pairingCode,
        });
        sqlite.run(`
        CREATE TRIGGER reject_accounts_insert_regfault BEFORE INSERT ON accounts
        BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: accounts'); END;
      `);
        const err = yield* Effect.flip(
          settle(svc.registrationStatus(begun.requestId, begun.claimSecret)),
        );
        expect(err._tag).toBe("DatabaseError");

        sqlite.run("DROP TRIGGER reject_accounts_insert_regfault");
        const done = yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret));
        expect(done.status === "complete" && done.handle).toBe("regfaultuser");
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("a free address is answered without waiting on the send", () => {
    const svc = createAuthService({ ...config, ceremonyStores: createDefaultCeremonyStores() });
    return Effect.gen(function* () {
      const sending = yield* Deferred.make<void>();
      const hangingEmailLayer = Layer.succeed(EmailService, {
        send: () => Deferred.succeed(sending, undefined).pipe(Effect.andThen(Effect.never)),
      });
      const answer = yield* svc
        .beginRegistration("quick@example.com", "quickmail", "1990-01-01")
        .pipe(
          Effect.provide(Layer.merge(createTestLayer(), hangingEmailLayer)),
          Effect.timeout("2 seconds"),
        );
      expect(answer.requestId).toMatch(/^signup_/);
      yield* Deferred.await(sending).pipe(Effect.timeout("2 seconds"));
    });
  });

  it.effect("a refused send leaves the request live, and a Resend's link finishes it", () => {
    let refuseNext = true;
    const email = makeLogEmailLive();
    const refusingOnce = Layer.succeed(EmailService, {
      send: (input) =>
        refuseNext
          ? Effect.sync(() => (refuseNext = false)).pipe(
              Effect.andThen(
                Effect.fail(new EmailError({ reason: "dispatch_failed", cause: 403 })),
              ),
            )
          : Effect.gen(function* () {
              const svc = yield* EmailService;
              return yield* svc.send(input);
            }).pipe(Effect.provide(email.layer)),
    });
    const svc = createAuthService(config);
    return Effect.gen(function* () {
      const begun = yield* settle(
        svc.beginRegistration("refused@example.com", "refused", "1990-01-01"),
      );
      expect(email.recorded()).toEqual([]);
      expect(yield* settle(svc.resendRegistration(begun.requestId, begun.claimSecret))).toEqual({
        status: "sent",
      });
      const link = latestLinkTo(email.recorded(), "refused@example.com")!;
      yield* svc.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      const done = yield* settle(svc.registrationStatus(begun.requestId, begun.claimSecret));
      expect(done.status).toBe("complete");
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), refusingOnce)));
  });
});

describe("findProfileByEmail + findProfileByHandle", () => {
  it.effect("returns null when user does not exist", () =>
    Effect.gen(function* () {
      const byEmail = yield* auth.findProfileByEmail("nobody@example.com");
      const byHandle = yield* auth.findProfileByHandle("nobody");
      expect(byEmail).toBeNull();
      expect(byHandle).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("finds user by email and by handle", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("heidi@example.com", "heidi");
      const byEmail = yield* auth.findProfileByEmail("heidi@example.com");
      const byHandle = yield* auth.findProfileByHandle("heidi");
      expect(byEmail).not.toBeNull();
      expect(byHandle).not.toBeNull();
      expect(byEmail!.id).toBe(byHandle!.id);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("issueTokens", () => {
  it.effect("issueTokens returns access + refresh tokens with handle in payload", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("ivan@example.com", "ivan", "Ivan");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      expect(tokens.accessToken).toBeTruthy();
      expect(tokens.refreshToken).toBeTruthy();
      expect(tokens.expiresIn).toBe(300);

      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      expect(claims.handle).toBe("ivan");
      expect(claims.displayName).toBe("Ivan");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("issuer pinning + clock tolerance", () => {
  it.effect("access tokens decode with iss === issuerUrl", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("iss-ok@example.com", "issok");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { decodeJwt } = yield* Effect.tryPromise(() => import("jose"));
      expect(decodeJwt(tokens.accessToken).iss).toBe(config.issuerUrl);
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      expect(claims.handle).toBe("issok");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a token with a wrong iss is rejected", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("iss-wrong@example.com", "isswrong");
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const wrongIss = yield* Effect.tryPromise(() =>
        new SignJWT({
          sub: profile.id,
          aud: "osn-access",
          email: profile.email,
          handle: profile.handle,
        })
          .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
          .setIssuedAt()
          .setIssuer("https://evil.example.com")
          .setExpirationTime(toEpochSeconds(now()) + 300)
          .sign(config.jwtPrivateKey),
      );
      const error = yield* Effect.flip(auth.verifyAccessToken(wrongIss));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a token ~20s in the future verifies; ~90s does not (30s tolerance)", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("iss-skew@example.com", "issskew");
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const nowSec = toEpochSeconds(now());
      const mint = (nbfOffset: number) =>
        Effect.tryPromise(() =>
          new SignJWT({
            sub: profile.id,
            aud: "osn-access",
            email: profile.email,
            handle: profile.handle,
          })
            .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
            .setIssuedAt(nowSec)
            .setNotBefore(nowSec + nbfOffset)
            .setIssuer(config.issuerUrl)
            .setExpirationTime(nowSec + nbfOffset + 300)
            .sign(config.jwtPrivateKey),
        );

      const near = yield* mint(20);
      const nearClaims = yield* auth.verifyAccessToken(near);
      expect(nearClaims.handle).toBe("issskew");

      const far = yield* mint(90);
      const error = yield* Effect.flip(auth.verifyAccessToken(far));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("passkey registration", () => {
  it.effect("beginPasskeyRegistration returns options with @handle as userName", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("passkey@example.com", "passkeyuser");
      const result = yield* auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        yield* signUpCaller(profile.accountId),
      );
      expect(result.options).toBeTruthy();
      expect(result.options.challenge).toBeTruthy();
      expect(result.options.user.name).toBe("@passkeyuser");
      const decoded = new TextDecoder().decode(
        Uint8Array.from(atob(result.options.user.id), (c) => c.charCodeAt(0)),
      );
      expect(decoded).not.toBe(profile.accountId);
      expect(decoded).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("beginPasskeyRegistration uses residentKey 'preferred' + UV 'required'", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("pk-opts@example.com", "pkopts");
      const result = yield* auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        yield* signUpCaller(profile.accountId),
      );
      expect(result.options.authenticatorSelection).toMatchObject({
        residentKey: "preferred",
        userVerification: "required",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("beginPasskeyRegistration fails for an unknown accountId", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.beginPasskeyRegistration("acc_nonexistent"));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("passkey login", () => {
  it.effect("completePasskeyLoginDirect rejects when no login challenge is live", () =>
    Effect.gen(function* () {
      yield* auth.registerProfile("pk-replay@example.com", "pkreplay");

      const bogusAssertion = {
        id: "x",
        rawId: "x",
        response: {},
        type: "public-key",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test shim; real AuthenticationResponseJSON is exhaustive
      } as any;

      const error = yield* Effect.flip(
        auth.completePasskeyLoginDirect({
          identifier: "pk-replay@example.com",
          assertion: bogusAssertion,
        }),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Challenge");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("beginPasskeyLogin(null) keeps userVerification 'required'", () =>
    Effect.gen(function* () {
      const result = yield* auth.beginPasskeyLogin(null);
      expect(result.options.userVerification).toBe("required");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("beginPasskeyLogin(identifier) uses userVerification 'required'", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("pk-login-opts@example.com", "pkloginopts");
      const { db } = yield* Db;
      yield* Effect.tryPromise(() =>
        db.insert(passkeys).values({
          id: "pk_aaaaaaaaaaaa",
          accountId: profile.accountId,
          credentialId: "cred-login-opts",
          publicKey: "AAAA",
          counter: 0,
          transports: null,
          createdAt: toDbDate(now()),
          label: null,
          lastUsedAt: null,
          aaguid: null,
          backupEligible: false,
          backupState: false,
          updatedAt: null,
        }),
      );
      const result = yield* auth.beginPasskeyLogin("pk-login-opts@example.com");
      expect(result.options.userVerification).toBe("required");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("completePasskeyLoginDirect rejects an unknown challengeId before DB work", () => {
    const database = createCapturingTestLayer();
    return Effect.gen(function* () {
      const bogusAssertion = {
        id: "x",
        rawId: "x",
        response: {},
        type: "public-key",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test shim
      } as any;
      const error = yield* Effect.flip(
        auth.completePasskeyLoginDirect({
          challengeId: "00000000-0000-0000-0000-000000000000",
          assertion: bogusAssertion,
        }),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Challenge");
      expect(database.captured).toEqual([]);
    }).pipe(Effect.provide(database.layer));
  });
});

describe("token refresh", () => {
  it.effect("refreshTokens issues new tokens from a valid refresh token", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "quinn@example.com", "quinn");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const refreshed = yield* auth.refreshTokens(tokens.refreshToken);
      expect(refreshed.accessToken).toBeTruthy();
      expect(refreshed.expiresIn).toBe(300);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refreshTokens fails with an invalid token", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.refreshTokens("not.a.token"));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("verifyAccessToken", () => {
  it.effect("verifies a valid access token and returns all claims", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("rose@example.com", "rose", "Rose");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      expect(claims.profileId).toBe(profile.id);
      expect(claims.email).toBe("rose@example.com");
      expect(claims.handle).toBe("rose");
      expect(claims.displayName).toBe("Rose");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("displayName is null when not set", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("sam@example.com", "sam");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      expect(claims.displayName).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails on a tampered token", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("tamper@example.com", "tamper");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const [header, payload, signature] = tokens.accessToken.split(".");
      const claims = Buffer.from(payload!, "base64url").toString("utf8");
      const changed = claims.replace('"handle":"tamper"', '"handle":"tampex"');
      expect(changed).not.toBe(claims);
      const tampered = [header, Buffer.from(changed, "utf8").toString("base64url"), signature].join(
        ".",
      );
      const error = yield* Effect.flip(auth.verifyAccessToken(tampered));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects a token without aud: 'osn-access'", () =>
    Effect.gen(function* () {
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const forged = yield* Effect.tryPromise(() =>
        new SignJWT({ sub: "usr_forged00000", email: "x@x.com", handle: "x" })
          .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
          .setIssuedAt()
          .setIssuer(config.issuerUrl)
          .setExpirationTime(toEpochSeconds(now()) + 300)
          .sign(config.jwtPrivateKey),
      );
      const error = yield* Effect.flip(auth.verifyAccessToken(forged));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Invalid token claims");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects a token with no exp claim", () =>
    Effect.gen(function* () {
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const everlasting = yield* Effect.tryPromise(() =>
        new SignJWT({ sub: "usr_forged00000", email: "x@x.com", handle: "x", aud: "osn-access" })
          .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
          .setIssuedAt()
          .setIssuer(config.issuerUrl)
          .sign(config.jwtPrivateKey),
      );
      const error = yield* Effect.flip(auth.verifyAccessToken(everlasting));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Invalid or expired access token");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("LogEmailLive local-mode behaviour", () => {
  function captureLogs() {
    const captured: string[] = [];
    const sinkLogger = Logger.make<unknown, void>((options) => {
      const msg = Array.isArray(options.message)
        ? options.message.join(" ")
        : String(options.message);
      captured.push(msg);
    });
    const loggerLayer = Logger.layer([sinkLogger]);
    return { captured, loggerLayer };
  }

  it.effect("beginRegistration logs template+subject+to, and records the rendered body", () => {
    const { svc, recorded, layer } = makeAuth();
    const { captured: logLines, loggerLayer } = captureLogs();
    return Effect.gen(function* () {
      yield* settle(
        svc
          .beginRegistration("dev@example.com", "devuser", "1990-01-01", "Dev User")
          .pipe(
            Effect.provide(loggerLayer),
            Effect.provideService(References.MinimumLogLevel, "Debug"),
          ),
      );

      const emailLogs = logLines.filter((l) => l.includes("[email:log]"));
      expect(emailLogs.length).toBe(1);
      expect(emailLogs[0]).toContain("template=link-registration");
      expect(emailLogs[0]).toContain('subject="Confirm your Musubi email"');
      expect(emailLogs[0]).toContain("to=dev@example.com");
      expect(emailLogs[0]).not.toContain("/verify/");
      expect(emailLogs[0]).not.toMatch(/[a-f0-9]{64}/);
      expect(emailLogs[0]).not.toContain("[REDACTED]");

      expect(latestLinkTo(recorded(), "dev@example.com")).not.toBeNull();
    }).pipe(Effect.provide(layer));
  });
});

describe("two-tier token model", () => {
  it.effect("verifyRefreshToken resolves the accountId from a session token", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "tier@example.com", "tier", "Tier");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { accountId } = yield* auth.verifyRefreshToken(tokens.refreshToken);
      expect(accountId).toBe(profile.accountId);
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      expect(claims.profileId).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("session token is opaque with ses_ prefix", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sesprefix@example.com", "sesprefix");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      expect(tokens.refreshToken).toMatch(/^ses_[0-9a-f]{40}$/);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refreshTokens resolves the default profile from account-scoped session token", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "refresh2@example.com", "refresh2");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const refreshed = yield* auth.refreshTokens(tokens.refreshToken);
      const claims = yield* auth.verifyAccessToken(refreshed.accessToken);
      expect(claims.profileId).toBe(profile.id);
      expect(claims.handle).toBe("refresh2");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refreshTokens rotates the session token and refuses the old one", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sametoken@example.com", "sametoken");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const refreshed = yield* auth.refreshTokens(tokens.refreshToken);
      expect(refreshed.refreshToken).not.toBe(tokens.refreshToken);
      expect(refreshed.refreshToken).toMatch(/^ses_[0-9a-f]{40}$/);
      const { accountId } = yield* auth.verifyRefreshToken(refreshed.refreshToken);
      expect(accountId).toBe(profile.accountId);
      const err = yield* Effect.flip(auth.verifyRefreshToken(tokens.refreshToken));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("findDefaultProfile returns the default profile for an account", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "default@example.com", "defaultp");
      const found = yield* auth.findDefaultProfile(profile.accountId);
      expect(found).not.toBeNull();
      expect(found!.id).toBe(profile.id);
      expect(found!.isDefault).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("findDefaultProfile returns null for a nonexistent account", () =>
    Effect.gen(function* () {
      const found = yield* auth.findDefaultProfile("acc_nonexistent");
      expect(found).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects a random string used as a session token", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "typemix@example.com", "typemix");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const err = yield* Effect.flip(auth.verifyRefreshToken(tokens.accessToken));
      expect(err._tag).toBe("AuthError");
      expect(err.message).toContain("Invalid or expired session");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("switchProfile", () => {
  const sessionOf = (profile: {
    id: string;
    accountId: string;
    email: string;
    handle: string;
    displayName: string | null;
  }) =>
    auth
      .issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )
      .pipe(Effect.map((t) => auth.hashSessionToken(t.refreshToken)));

  it.effect("issues new access token for target profile", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("switch@example.com", "switchme");
      const result = yield* auth.switchProfile(
        profile.accountId,
        profile.id,
        yield* sessionOf(profile),
      );
      expect(result.accessToken).toBeTruthy();
      expect(result.expiresIn).toBe(300);
      expect(result.profile.id).toBe(profile.id);
      expect(result.profile.handle).toBe("switchme");

      const claims = yield* auth.verifyAccessToken(result.accessToken);
      expect(claims.profileId).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails when target profile does not exist", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("switch2@example.com", "switch2");
      const error = yield* Effect.flip(
        auth.switchProfile(profile.accountId, "usr_nonexistent", yield* sessionOf(profile)),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Profile not found");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails when target profile belongs to a different account", () =>
    Effect.gen(function* () {
      const alice = yield* auth.registerProfile("alice_switch@example.com", "alice_switch");
      const bob = yield* auth.registerProfile("bob_switch@example.com", "bob_switch");
      const error = yield* Effect.flip(
        auth.switchProfile(alice.accountId, bob.id, yield* sessionOf(alice)),
      );
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("does not belong to this account");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails when account does not exist", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        auth.switchProfile("acc_nonexistent", "usr_any", "0".repeat(64)),
      );
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("listAccountProfiles", () => {
  it.effect("returns all profiles for the account", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("listme@example.com", "listme", "List Me");
      const result = yield* auth.listAccountProfiles(profile.accountId);
      expect(result.profiles).toHaveLength(1);
      expect(result.profiles[0]!.id).toBe(profile.id);
      expect(result.profiles[0]!.handle).toBe("listme");
      expect(result.profiles[0]!.displayName).toBe("List Me");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails for nonexistent account", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(auth.listAccountProfiles("acc_nonexistent"));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("server-side sessions", () => {
  it.effect("invalidateSession makes the session token unusable", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "revoke@example.com", "revoke");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const { accountId } = yield* auth.verifyRefreshToken(tokens.refreshToken);
      expect(accountId).toBe(profile.accountId);

      yield* auth.invalidateSession(tokens.refreshToken);

      const error = yield* Effect.flip(auth.verifyRefreshToken(tokens.refreshToken));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Invalid or expired session");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("invalidateSession is idempotent (no error on double-invalidate)", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "idem@example.com", "idem");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      yield* auth.invalidateSession(tokens.refreshToken);
      yield* auth.invalidateSession(tokens.refreshToken);
      const err = yield* Effect.flip(auth.refreshTokens(tokens.refreshToken));
      expect(err._tag).toBe("AuthError");
      expect(err.message).toContain("Invalid or expired session");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("invalidated session cannot be used for refreshTokens", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "norefresh@example.com", "norefresh");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      yield* auth.invalidateSession(tokens.refreshToken);

      const error = yield* Effect.flip(auth.refreshTokens(tokens.refreshToken));
      expect(error._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("each issueTokens call creates a distinct session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "distinct@example.com", "distinct");
      const t1 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const t2 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      expect(t1.refreshToken).not.toBe(t2.refreshToken);

      yield* auth.invalidateSession(t1.refreshToken);
      const { accountId } = yield* auth.verifyRefreshToken(t2.refreshToken);
      expect(accountId).toBe(profile.accountId);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("expired session is cleaned up and rejected on verify", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const rowsOf = (accountId: string) =>
      (
        sqlite.query("SELECT count(*) AS n FROM sessions WHERE account_id = ?").get(accountId) as {
          n: number;
        }
      ).n;
    return Effect.gen(function* () {
      const svc = createAuthService({ ...config, refreshTokenTtl: 0 });
      const profile = yield* svc.registerProfile("expired@example.com", "expired");
      const tokens = yield* svc.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      expect(rowsOf(profile.accountId)).toBe(1);

      const error = yield* Effect.flip(svc.verifyRefreshToken(tokens.refreshToken));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Invalid or expired session");
      expect(rowsOf(profile.accountId)).toBe(0);
    }).pipe(Effect.provide(layer));
  });
});

describe("refresh token rotation", () => {
  it.effect("refreshed token can be used for a second refresh (chain)", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "chain@example.com", "chain");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const r1 = yield* auth.refreshTokens(tokens.refreshToken);
      const r2 = yield* auth.refreshTokens(r1.refreshToken);
      expect(r2.refreshToken).not.toBe(r1.refreshToken);
      expect(r2.accessToken).toBeTruthy();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "replaying a rotated-out token WITHIN the grace window is a benign race (family preserved)",
    () =>
      Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "reuse-grace@example.com", "reusegrace");
        const tokens = yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );

        const r1 = yield* auth.refreshTokens(tokens.refreshToken);

        const err1 = yield* Effect.flip(auth.refreshTokens(tokens.refreshToken));
        expect(err1._tag).toBe("AuthError");

        const stillValid = yield* auth.verifyRefreshToken(r1.refreshToken);
        expect(stillValid.accountId).toBe(profile.accountId);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("replaying a rotated-out token OUTSIDE the grace window revokes the family", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "reuse-old@example.com", "reuseold");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const r1 = yield* auth.refreshTokens(tokens.refreshToken);
      sqlite.run("UPDATE rotated_sessions SET rotated_at = 0");

      const err1 = yield* Effect.flip(auth.refreshTokens(tokens.refreshToken));
      expect(err1._tag).toBe("AuthError");

      const err2 = yield* Effect.flip(auth.verifyRefreshToken(r1.refreshToken));
      expect(err2._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("verifyRefreshToken returns familyId and sessionId", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "family@example.com", "family");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const result = yield* auth.verifyRefreshToken(tokens.refreshToken);
      expect(result.accountId).toBe(profile.accountId);
      expect(result.familyId).toMatch(/^sfam_/);
      expect(result.sessionId).toBeTruthy();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("verifyRefreshToken's authentication time is a fresh session's creation time", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "verify-meta@example.com", "verifymeta");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const result = yield* auth.verifyRefreshToken(tokens.refreshToken);
      const row = sqlite
        .query("SELECT created_at AS createdAt FROM sessions WHERE id = ?")
        .get(result.sessionId) as { createdAt: number };
      expect(result.authenticatedAt).toBe(row.createdAt);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rotation carries uaLabel and authenticatedAt, and no IP hash", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    // DEFER: the test adds production's leftover `sessions.ip_hash` until englishstreetventures/osn#2431 lands.
    const hasIpHash = sqlite
      .query("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'ip_hash'")
      .get();
    if (!hasIpHash) sqlite.run("ALTER TABLE sessions ADD COLUMN ip_hash text");
    const svc = createAuthService({ ...config, sessionIpPepper: "x".repeat(32) });
    const device = (sessionId: string) =>
      sqlite
        .query("SELECT ua_label AS uaLabel, ip_hash AS ipHash FROM sessions WHERE id = ?")
        .get(sessionId) as { uaLabel: string | null; ipHash: string | null };
    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(svc, "rot-carry@example.com", "rotcarry");
      const tokens = yield* svc.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        { uaLabel: "Safari on iOS", ip: "203.0.113.9" },
      );
      const before = yield* svc.verifyRefreshToken(tokens.refreshToken);
      expect(device(before.sessionId)).toEqual({ uaLabel: "Safari on iOS", ipHash: null });

      sqlite.run("UPDATE sessions SET ip_hash = ? WHERE id = ?", [
        "a".repeat(64),
        before.sessionId,
      ]);
      const rotated = yield* svc.refreshTokens(tokens.refreshToken);
      const after = yield* svc.verifyRefreshToken(rotated.refreshToken);

      expect(after.sessionId).not.toBe(before.sessionId);
      expect(after.familyId).toBe(before.familyId);
      expect(device(after.sessionId)).toEqual({ uaLabel: "Safari on iOS", ipHash: null });
      expect(after.authenticatedAt).toBe(before.authenticatedAt);
    }).pipe(Effect.provide(layer));
  });
});

describe("invalidateOtherAccountSessions", () => {
  it.effect("revokes all sessions except the specified one", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "h1@example.com", "h1user");

      const t1 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const t2 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const { sessionId } = yield* auth.verifyRefreshToken(t1.refreshToken);
      yield* auth.invalidateOtherAccountSessions(profile.accountId, sessionId);

      yield* auth.verifyRefreshToken(t1.refreshToken);

      const err = yield* Effect.flip(auth.verifyRefreshToken(t2.refreshToken));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});
