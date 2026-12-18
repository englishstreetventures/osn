import { it, expect, describe } from "@effect/vitest";
import { base32Decode, deriveTotpCode } from "@shared/crypto/totp";
import { makeLogEmailLive } from "@shared/email";
import { Effect, Layer } from "effect";
import { beforeAll } from "vitest";

import type { CeremonyStore } from "../../src/lib/ceremony-store";
import { now } from "../../src/lib/clock";
import { createDurableCoordination } from "../../src/lib/coordination/durable";
import { createAuthService } from "../../src/services/auth";
import { MAX_OTP_ATTEMPTS, TOTP_MAX_ENROLL_ATTEMPTS } from "../../src/services/auth/constants";
import { createDefaultCeremonyStores, type CeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import { createTestLayerWithSqlite } from "../helpers/db";
import { latestLinkTo } from "../helpers/registration";
import { confirmedEmailChange } from "../helpers/step-up-link";
import { mintingSession, mintStepUpToken } from "../helpers/step-up-session";

const BURST = 3;

let base: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  base = await makeTestAuthConfig();
});

function heldTogether(stores: CeremonyStores) {
  let batch: { readonly size: number; readonly waiting: (() => void)[] } | null = null;
  const answer = async <A>(run: Promise<A>): Promise<A> => {
    const value = await run;
    const current = batch;
    if (!current) return value;
    await new Promise<void>((resolve) => {
      current.waiting.push(resolve);
      if (current.waiting.length < current.size) return;
      batch = null;
      for (const release of current.waiting) release();
    });
    return value;
  };
  const out = {} as Record<keyof CeremonyStores, unknown>;
  for (const [name, store] of Object.entries(stores) as [
    keyof CeremonyStores,
    CeremonyStore<unknown>,
  ][]) {
    out[name] = {
      ...store,
      get: (key: string) => answer(store.get(key)),
      guess: (key: string) => answer(store.guess(key)),
      take: (key: string) => answer(store.take(key)),
    };
  }
  return {
    ceremonyStores: out as CeremonyStores,
    together: (size: number) => {
      batch = { size, waiting: [] };
    },
  };
}

const bundles = {
  memory: () => heldTogether(createDefaultCeremonyStores()),
  durable_object: () =>
    heldTogether(createDurableCoordination(createFakeNamespace().ns, () => {}).ceremonyStores),
} as const;

function capture() {
  const email = makeLogEmailLive();
  const db = createTestLayerWithSqlite();
  return {
    layer: Layer.merge(db.layer, email.layer),
    sqlite: db.sqlite,
    recorded: () => email.recorded(),
  };
}

const wrongFor = (right: string): string => (right === "000000" ? "111111" : "000000");

const codeFor = (secret: string) =>
  Effect.promise(() =>
    deriveTotpCode(base32Decode(secret), Math.floor(now().epochMilliseconds / 1000 / 30)),
  );

describe.each(Object.entries(bundles))("attempt counting on the %s bundle", (_name, bundle) => {
  it.live(
    "emailed recovery link: of two polls of a confirmed request at once, exactly one gets the session",
    () => {
      const mail = capture();
      const { ceremonyStores, together } = bundle();
      const auth = createAuthService({ ...base, ceremonyStores });
      return Effect.gen(function* () {
        yield* auth.registerProfile("att-rec2@example.com", "attrec2");
        const begun = yield* settle(auth.beginEmailRecovery("att-rec2@example.com"));
        const link = latestLinkTo(mail.recorded(), "att-rec2@example.com")!;
        expect(
          yield* auth.confirmEmailLink(link.requestId, {
            linkSecret: link.linkSecret,
            pairingPick: begun.pairingCode,
          }),
        ).toBe("confirmed");
        together(2);
        const polls = yield* Effect.all(
          [0, 1].map(() => auth.emailRecoveryStatus(begun.requestId, begun.claimSecret)),
          { concurrency: "unbounded" },
        );
        const statuses = polls.map((p) => p.status).toSorted();
        expect(statuses).toEqual(["complete", "expired"]);
        expect(
          yield* Effect.promise(() => ceremonyStores.emailLinks.get(begun.requestId)),
        ).toBeNull();
      }).pipe(Effect.provide(mail.layer));
    },
  );

  it.live("TOTP enrolment: a burst of wrong codes spends the secret; a new one works", () => {
    const mail = capture();
    const { ceremonyStores, together } = bundle();
    const auth = createAuthService({ ...base, ceremonyStores });
    return Effect.gen(function* () {
      const profile = yield* auth.registerProfile("att-totp@example.com", "atttotp");
      const token = () => mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll");
      const first = yield* auth.beginTotpEnrollment(profile.accountId, yield* token());
      const right = yield* codeFor(first.totpSecret);

      together(TOTP_MAX_ENROLL_ATTEMPTS + BURST);
      yield* Effect.all(
        Array.from({ length: TOTP_MAX_ENROLL_ATTEMPTS + BURST }, () =>
          Effect.flip(auth.completeTotpEnrollment(profile.accountId, wrongFor(right), null)),
        ),
        { concurrency: "unbounded" },
      );

      const afterCap = yield* Effect.flip(
        auth.completeTotpEnrollment(profile.accountId, right, null),
      );
      expect(afterCap._tag).toBe("AuthError");

      const second = yield* auth.beginTotpEnrollment(profile.accountId, yield* token());
      const done = yield* auth.completeTotpEnrollment(
        profile.accountId,
        yield* codeFor(second.totpSecret),
        null,
      );
      expect(done.enrolled).toBe(true);
    }).pipe(Effect.provide(mail.layer));
  });

  it.live("TOTP enrolment: of two right codes sent at once, exactly one enrols", () => {
    const mail = capture();
    const { ceremonyStores, together } = bundle();
    const auth = createAuthService({ ...base, ceremonyStores });
    return Effect.gen(function* () {
      const profile = yield* auth.registerProfile("att-totp2@example.com", "atttotp2");
      const token = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll");
      const begun = yield* auth.beginTotpEnrollment(profile.accountId, token);
      const right = yield* codeFor(begun.totpSecret);
      together(2);
      const results = yield* Effect.all(
        [0, 1].map(() =>
          Effect.result(auth.completeTotpEnrollment(profile.accountId, right, null)),
        ),
        { concurrency: "unbounded" },
      );
      const enrolled = results.filter((r) => r._tag === "Success");
      expect(enrolled.map((r) => r.success)).toEqual([{ enrolled: true }]);
      const refused = results.filter((r) => r._tag === "Failure");
      expect(refused.map((r) => r.failure._tag)).toEqual(["AuthError"]);
      const rows = mail.sqlite
        .query("SELECT COUNT(*) AS n FROM totp_credentials WHERE account_id = ?")
        .get(profile.accountId) as { n: number };
      expect(rows.n).toBe(1);
    }).pipe(Effect.provide(mail.layer));
  });

  it.live(
    "email change: of two completes of one confirmed request at once, each with its own token, exactly one commits",
    () => {
      const mail = capture();
      const { ceremonyStores, together } = bundle();
      const auth = createAuthService({ ...base, ceremonyStores });
      return Effect.gen(function* () {
        const profile = yield* auth.registerProfile("att-ec2@example.com", "attec2");
        const device = yield* mintingSession(profile.accountId);
        const tokens = yield* Effect.all(
          [0, 1].map(() => auth.issueStepUpToken(device, "otp", "email_change")),
        );
        const begun = yield* confirmedEmailChange(
          auth,
          profile.accountId,
          "att-ec2-new@example.com",
          mail.recorded,
        );
        together(2);
        const results = yield* Effect.all(
          tokens.map((token) =>
            Effect.result(
              auth.completeEmailChange(
                profile.accountId,
                profile.id,
                begun.requestId,
                begun.claimSecret,
                token,
                device.sessionHash,
              ),
            ),
          ),
          { concurrency: "unbounded" },
        );
        const committed = results.filter((r) => r._tag === "Success");
        expect(committed.map((r) => r.success)).toEqual([{ email: "att-ec2-new@example.com" }]);
        const refused = results.filter((r) => r._tag === "Failure");
        expect(refused.map((r) => r.failure._tag)).toEqual(["AuthError"]);
        expect(refused[0]!.failure.message).toMatch(/invalid or expired link/i);
        const rows = mail.sqlite
          .query("SELECT COUNT(*) AS n FROM email_changes WHERE account_id = ?")
          .get(profile.accountId) as { n: number };
        expect(rows.n).toBe(1);
      }).pipe(Effect.provide(mail.layer));
    },
  );

  it.live("registration: a burst of wrong link secrets spends the link; a restart works", () => {
    const mail = capture();
    const { ceremonyStores, together } = bundle();
    const auth = createAuthService({ ...base, ceremonyStores });
    const address = "att-reg@example.com";
    return Effect.gen(function* () {
      const begun = yield* settle(auth.beginRegistration(address, "attreg", "1990-01-01"));
      const link = latestLinkTo(mail.recorded(), address)!;
      const wrong = { linkSecret: "0".repeat(64), pairingPick: begun.pairingCode };

      together(MAX_OTP_ATTEMPTS + BURST);
      yield* Effect.all(
        Array.from({ length: MAX_OTP_ATTEMPTS + BURST }, () =>
          auth.confirmEmailLink(link.requestId, wrong),
        ),
        { concurrency: "unbounded" },
      );

      const afterCap = yield* auth.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      });
      expect(afterCap).toBe("expired");

      const again = yield* settle(
        auth.beginRegistration(address, "attreg", "1990-01-01", undefined, {
          requestId: begun.requestId,
          retireSecret: begun.retireSecret,
        }),
      );
      const next = latestLinkTo(mail.recorded(), address)!;
      expect(next.requestId).toBe(again.requestId);
      yield* auth.confirmEmailLink(next.requestId, {
        linkSecret: next.linkSecret,
        pairingPick: again.pairingCode,
      });
      const done = yield* settle(auth.registrationStatus(again.requestId, again.claimSecret));
      expect(done.status === "complete" && done.handle).toBe("attreg");
    }).pipe(Effect.provide(mail.layer));
  });
});
