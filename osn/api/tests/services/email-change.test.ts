import { it, expect, describe } from "@effect/vitest";
import { accounts, emailChanges } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { EmailError, EmailService, type RecordedEmail } from "@shared/email";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll, vi } from "vitest";

import { now, toEpochSeconds, duration } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { createInMemoryAccountCap } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey } from "../helpers/passkey-row";
import {
  confirmedEmailChange,
  NO_LIVE_SESSION,
  stepUpThroughService,
} from "../helpers/step-up-link";
import { mintingSession, mintStepUpToken } from "../helpers/step-up-session";

function makeEmailCapture() {
  const { layer, sqlite, email } = createTestLayerWithSqlite();
  return {
    layer,
    sqlite,
    captured: {
      recorded: () => email.recorded(),
      notices: () => email.recorded().filter((e) => e.template === "email-changed"),
    },
  };
}

type RawSqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];

const changeEventsOf = (sqlite: RawSqlite, accountId: string): number =>
  (
    sqlite
      .query(
        "SELECT count(*) AS n FROM security_events WHERE account_id = ? AND kind = 'email_changed'",
      )
      .get(accountId) as { n: number }
  ).n;

const recipientsOf = (notices: readonly RecordedEmail[]): string[] => notices.map((e) => e.to);

type AuthService = ReturnType<typeof createAuthService>;

const completeSettled = (
  auth: AuthService,
  profile: { readonly id: string; readonly accountId: string },
  request: { readonly requestId: string; readonly claimSecret: string },
  stepUpToken: string,
  eventMeta?: { ip?: string; uaLabel?: string },
  currentSessionHash: string = NO_LIVE_SESSION,
) =>
  settle(
    auth.completeEmailChange(
      profile.accountId,
      profile.id,
      request.requestId,
      request.claimSecret,
      stepUpToken,
      currentSessionHash,
      eventMeta,
    ),
  );

let baseConfig: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  baseConfig = await makeTestAuthConfig();
});

const setup = (
  email: string,
  handle: string,
  captured: ReturnType<typeof makeEmailCapture>["captured"],
) =>
  Effect.gen(function* () {
    const auth = createAuthService(baseConfig);
    const profile = yield* registerWithPasskey(auth, email, handle);
    const stepUpToken = yield* stepUpThroughService(
      auth,
      profile.accountId,
      "email_change",
      captured.recorded,
    );
    return { auth, profile, stepUpToken };
  });

describe("beginEmailChange + completeEmailChange", () => {
  it.effect("happy path: swaps email, returns the new address, revokes other sessions", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile, stepUpToken } = yield* setup(
        "ec-happy@example.com",
        "echappy",
        captured,
      );

      const me = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const other = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const otpCode = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-happy-new@example.com",
        captured.recorded,
      );
      const result = yield* auth.completeEmailChange(
        profile.accountId,
        profile.id,
        otpCode.requestId,
        otpCode.claimSecret,
        stepUpToken,
        auth.hashSessionToken(me.refreshToken),
      );
      expect(result.email).toBe("ec-happy-new@example.com");

      yield* auth.verifyRefreshToken(me.refreshToken);
      const err = yield* Effect.flip(auth.verifyRefreshToken(other.refreshToken));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects a missing / invalid step-up token", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile } = yield* setup("ec-nostepup@example.com", "ecnostepup", captured);
      const begun = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-nostepup-new@example.com",
        captured.recorded,
      );
      const err = yield* Effect.flip(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          begun.requestId,
          begun.claimSecret,
          "not.a.jwt",
          NO_LIVE_SESSION,
        ),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Invalid step-up token");

      const missing = yield* Effect.flip(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          begun.requestId,
          begun.claimSecret,
          "",
          NO_LIVE_SESSION,
        ),
      );
      expect(missing._tag).toBe("AuthError");
      expect(missing.message).toBe("Invalid step-up token");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects at complete time when another account wins the email in the meantime", () => {
    const { layer, captured, sqlite } = makeEmailCapture();
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const a = yield* setup("ec-race-a@example.com", "ecracea", captured);
      const b = yield* setup("ec-race-b@example.com", "ecraceb", captured);

      const target = "ec-race-target@example.com";

      const codeA = yield* confirmedEmailChange(
        a.auth,
        a.profile.accountId,
        target,
        captured.recorded,
      );

      const codeB = yield* confirmedEmailChange(
        b.auth,
        b.profile.accountId,
        target,
        captured.recorded,
      );
      const bResult = yield* completeSettled(b.auth, b.profile, codeB, b.stepUpToken);
      expect(bResult.email).toBe(target);

      const aTokens = yield* a.auth.issueTokens(
        a.profile.id,
        a.profile.accountId,
        a.profile.email,
        a.profile.handle,
        a.profile.displayName,
      );

      const err = yield* Effect.flip(completeSettled(a.auth, a.profile, codeA, a.stepUpToken));
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/invalid or expired link/i);
      expect(err).toMatchObject({ metricResult: "conflict" });

      const [aAccount] = yield* Effect.promise(async () =>
        db.select().from(accounts).where(eq(accounts.id, a.profile.accountId)).all(),
      );
      expect(aAccount?.email).toBe("ec-race-a@example.com");
      const [bAccount] = yield* Effect.promise(async () =>
        db.select().from(accounts).where(eq(accounts.id, b.profile.accountId)).all(),
      );
      expect(bAccount?.email).toBe(target);
      const aEmailChanges = yield* Effect.promise(async () =>
        db.select().from(emailChanges).where(eq(emailChanges.accountId, a.profile.accountId)).all(),
      );
      expect(aEmailChanges).toHaveLength(0);

      yield* a.auth.verifyRefreshToken(aTokens.refreshToken);

      expect(changeEventsOf(sqlite, a.profile.accountId)).toBe(0);
      expect(recipientsOf(captured.notices())).toEqual(["ec-race-b@example.com"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("succeeds completing a change to a free address (positive control)", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const c = yield* setup("ec-race-c@example.com", "ecracec", captured);
      const codeC = yield* confirmedEmailChange(
        c.auth,
        c.profile.accountId,
        "ec-race-c-new@example.com",
        captured.recorded,
      );
      const result = yield* c.auth.completeEmailChange(
        c.profile.accountId,
        c.profile.id,
        codeC.requestId,
        codeC.claimSecret,
        c.stepUpToken,
        NO_LIVE_SESSION,
      );
      expect(result.email).toBe("ec-race-c-new@example.com");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects an invalid new-email address", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile } = yield* setup("ec-badaddr@example.com", "ecbadaddr", captured);
      const err = yield* Effect.flip(auth.beginEmailChange(profile.accountId, "not-an-email"));
      expect(err._tag).toBe("ValidationError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects a change to the caller's own current email", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile } = yield* setup("ec-selfemail@example.com", "ecselfemail", captured);
      const err = yield* Effect.flip(
        auth.beginEmailChange(profile.accountId, "ec-selfemail@example.com"),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/matches current email/i);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects a change to the caller's own email in a different case", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile } = yield* setup("ec-selfcase@example.com", "ecselfcase", captured);
      const err = yield* Effect.flip(
        auth.beginEmailChange(profile.accountId, "EC-SELFCASE@EXAMPLE.COM"),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/matches current email/i);
    }).pipe(Effect.provide(layer));
  });

  it.effect("caps the number of email-change begins per account", () => {
    const { layer } = makeEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService({
        ...baseConfig,
        emailChangeBeginCap: createInMemoryAccountCap(2, duration({ minutes: 1 })),
      });
      const profile = yield* registerWithPasskey(auth, "ec-begincap@example.com", "ecbegincap");
      yield* auth.beginEmailChange(profile.accountId, "ec-begincap-1@example.com");
      yield* auth.beginEmailChange(profile.accountId, "ec-begincap-2@example.com");
      const err = yield* Effect.flip(
        auth.beginEmailChange(profile.accountId, "ec-begincap-3@example.com"),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/too many email change attempts/i);
    }).pipe(Effect.provide(layer));
  });

  it.effect("surfaces a non-uniqueness constraint failure as DatabaseError", () => {
    const { layer, captured, sqlite } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile, stepUpToken } = yield* setup(
        "ec-fault@example.com",
        "ecfault",
        captured,
      );
      const code = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-fault-new@example.com",
        captured.recorded,
      );

      sqlite.exec(
        `CREATE TRIGGER ec_force_fault BEFORE INSERT ON email_changes
         BEGIN SELECT RAISE(ABORT, 'NOT NULL constraint failed: email_changes.new_email'); END;`,
      );

      const err = yield* Effect.flip(completeSettled(auth, profile, code, stepUpToken));
      expect(err._tag).toBe("DatabaseError");
      const row = sqlite
        .query("SELECT email FROM accounts WHERE id = ?")
        .get(profile.accountId) as {
        email: string;
      };
      expect(row.email).toBe("ec-fault-new@example.com");
      expect(captured.notices()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects completing a request that does not exist", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile, stepUpToken } = yield* setup(
        "ec-nopending@example.com",
        "ecnopending",
        captured,
      );
      const err = yield* Effect.flip(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          "emailchange_000000000000",
          "0".repeat(64),
          stepUpToken,
          NO_LIVE_SESSION,
        ),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/invalid or expired link/i);
    }).pipe(Effect.provide(layer));
  });

  it.live("rejects completing after the pending change has expired", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService({ ...baseConfig, otpTtl: 1 });
      const profile = yield* registerWithPasskey(auth, "ec-expired@example.com", "ecexpired");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "email_change",
        captured.recorded,
      );
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      const code = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-expired-new@example.com",
        captured.recorded,
      );

      vi.setSystemTime(now().epochMilliseconds + 1_001);

      const err = yield* Effect.flip(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          code.requestId,
          code.claimSecret,
          stepUpToken,
          NO_LIVE_SESSION,
        ),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/invalid or expired link/i);
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())), Effect.provide(layer));
  });

  it.effect("a conflicted pending change cannot be resurrected by retrying", () => {
    const { layer, captured, sqlite } = makeEmailCapture();
    return Effect.gen(function* () {
      const a = yield* setup("ec-s2-a@example.com", "ecs2a", captured);
      const b = yield* setup("ec-s2-b@example.com", "ecs2b", captured);

      const target = "ec-s2-target@example.com";

      const codeA = yield* confirmedEmailChange(
        a.auth,
        a.profile.accountId,
        target,
        captured.recorded,
      );

      const codeB = yield* confirmedEmailChange(
        b.auth,
        b.profile.accountId,
        target,
        captured.recorded,
      );
      yield* b.auth.completeEmailChange(
        b.profile.accountId,
        b.profile.id,
        codeB.requestId,
        codeB.claimSecret,
        b.stepUpToken,
        NO_LIVE_SESSION,
      );

      const firstErr = yield* Effect.flip(
        a.auth.completeEmailChange(
          a.profile.accountId,
          a.profile.id,
          codeA.requestId,
          codeA.claimSecret,
          a.stepUpToken,
          NO_LIVE_SESSION,
        ),
      );
      expect(firstErr._tag).toBe("AuthError");

      sqlite.exec(
        `CREATE TRIGGER ec_block_update BEFORE UPDATE ON accounts
         BEGIN SELECT RAISE(ABORT, 'NOT NULL constraint failed: accounts.email'); END;`,
      );

      const freshStepUpToken = yield* stepUpThroughService(
        a.auth,
        a.profile.accountId,
        "email_change",
        captured.recorded,
      );

      const secondErr = yield* Effect.flip(
        a.auth.completeEmailChange(
          a.profile.accountId,
          a.profile.id,
          codeA.requestId,
          codeA.claimSecret,
          freshStepUpToken,
          NO_LIVE_SESSION,
        ),
      );
      expect(secondErr._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("enforces 2-per-7-days cap", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService(baseConfig);
      const profile = yield* registerWithPasskey(auth, "ec-cap@example.com", "eccap");

      const issueStepUp = stepUpThroughService(
        auth,
        profile.accountId,
        "email_change",
        captured.recorded,
      );

      const performChange = (newEmail: string) =>
        Effect.gen(function* () {
          const stepUpToken = yield* issueStepUp;
          const code = yield* confirmedEmailChange(
            auth,
            profile.accountId,
            newEmail,
            captured.recorded,
          );
          return yield* auth.completeEmailChange(
            profile.accountId,
            profile.id,
            code.requestId,
            code.claimSecret,
            stepUpToken,
            NO_LIVE_SESSION,
          );
        });

      yield* performChange("ec-cap-1@example.com");
      yield* performChange("ec-cap-2@example.com");
      const err = yield* Effect.flip(performChange("ec-cap-3@example.com"));
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(/limit reached/i);
    }).pipe(Effect.provide(layer));
  });

  for (const [age, refused] of [
    [604_800, true],
    [604_801, false],
  ] as const) {
    it.effect(
      `${refused ? "counts" : "no longer counts"} two changes completed ${age} s ago toward the cap`,
      () => {
        const { layer, captured, sqlite } = makeEmailCapture();
        return Effect.gen(function* () {
          vi.setSystemTime(1_767_225_600_000);
          const { auth, profile } = yield* setup(
            `ec-window${age}@example.com`,
            `ecwindow${age}`,
            captured,
          );
          const completedAt = toEpochSeconds(now()) - age;
          for (const suffix of ["1", "2"]) {
            sqlite
              .query(
                `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
                 VALUES (?, ?, ?, ?, ?)`,
              )
              .run(
                `ech_window${age}_${suffix}`,
                profile.accountId,
                `ec-window${age}-old@example.com`,
                `ec-window${age}-new-${suffix}@example.com`,
                completedAt,
              );
          }

          const begun = yield* Effect.result(
            auth.beginEmailChange(profile.accountId, `ec-window${age}-next@example.com`),
          );

          expect(begun._tag).toBe(refused ? "Failure" : "Success");
          if (begun._tag === "Failure") expect(begun.failure.message).toMatch(/limit reached/i);
        }).pipe(Effect.provide(layer), Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
      },
    );
  }

  it.effect("caps identically regardless of whether the target address is taken", () => {
    const { layer, captured, sqlite } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile } = yield* setup(
        "ec-capcollision@example.com",
        "eccapcollision",
        captured,
      );
      yield* registerWithPasskey(auth, "ec-capcollision-taken@example.com", "eccapcollisiontaken");

      const nowSec = toEpochSeconds(now());
      for (const suffix of ["1", "2"]) {
        sqlite
          .query(
            `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(
            `ech_capcollision_${suffix}`,
            profile.accountId,
            "ec-capcollision-old@example.com",
            `ec-capcollision-new-${suffix}@example.com`,
            nowSec,
          );
      }

      const takenErr = yield* Effect.flip(
        auth.beginEmailChange(profile.accountId, "ec-capcollision-taken@example.com"),
      );
      const freeErr = yield* Effect.flip(
        auth.beginEmailChange(profile.accountId, "ec-capcollision-free@example.com"),
      );
      expect(takenErr._tag).toBe("AuthError");
      expect(freeErr._tag).toBe("AuthError");
      expect(takenErr.message).toMatch(/limit reached/i);
      expect(freeErr.message).toBe(takenErr.message);
    }).pipe(Effect.provide(layer));
  });
});

describe("the change notice", () => {
  it.effect(
    "a completed change records one email_changed event, with the device it came from",
    () => {
      const { layer, captured, sqlite } = makeEmailCapture();
      return Effect.gen(function* () {
        const auth = createAuthService({ ...baseConfig, sessionIpPepper: "x".repeat(32) });
        const profile = yield* registerWithPasskey(auth, "ec-ev@example.com", "ecev");
        const token = yield* mintStepUpToken(auth, profile.accountId, "otp", "email_change");
        const request = yield* confirmedEmailChange(
          auth,
          profile.accountId,
          "ec-ev-new@example.com",
          captured.recorded,
        );
        yield* completeSettled(auth, profile, request, token, {
          ip: "203.0.113.7",
          uaLabel: "Firefox on macOS",
        });

        expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
        const { events } = yield* auth.listUnacknowledgedSecurityEvents(profile.accountId);
        const event = events.find((e) => e.kind === "email_changed");
        expect(event?.uaLabel).toBe("Firefox on macOS");
        expect(event?.ipHash).toMatch(/^[a-f0-9]{64}$/);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("a completed change mails the address it replaced, naming the new one masked", () => {
    const { layer, captured } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile, stepUpToken } = yield* setup(
        "ec-mail@example.com",
        "ecmail",
        captured,
      );
      const request = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "zed-new@elsewhere.test",
        captured.recorded,
      );
      yield* completeSettled(auth, profile, request, stepUpToken);

      const notices = captured.notices();
      expect(recipientsOf(notices)).toEqual(["ec-mail@example.com"]);
      expect(notices[0]!.text).toContain("z•••@elsewhere.test");
      expect(notices[0]!.text).not.toContain("zed-new");
    }).pipe(Effect.provide(layer));
  });

  it.effect("a change refused by the cap records no event and mails no notice", () => {
    const { layer, captured, sqlite } = makeEmailCapture();
    return Effect.gen(function* () {
      const { auth, profile, stepUpToken } = yield* setup(
        "ec-capev@example.com",
        "eccapev",
        captured,
      );
      const request = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-capev-new@example.com",
        captured.recorded,
      );
      const nowSec = toEpochSeconds(now());
      for (const suffix of ["1", "2"]) {
        sqlite
          .query(
            `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(
            `ech_capev_${suffix}`,
            profile.accountId,
            "ec-capev-old@example.com",
            `ec-capev-seed-${suffix}@example.com`,
            nowSec,
          );
      }

      const err = yield* Effect.flip(completeSettled(auth, profile, request, stepUpToken));
      expect(err.message).toMatch(/limit reached/i);
      expect(changeEventsOf(sqlite, profile.accountId)).toBe(0);
      expect(captured.notices()).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a mailer that refuses the notice does not fail the change", () => {
    const { layer: base, sqlite, email } = createTestLayerWithSqlite();
    let refused = 0;
    const refusingNotice = Layer.effect(
      EmailService,
      Effect.gen(function* () {
        const inner = yield* EmailService;
        return {
          send: (input) =>
            input.template === "email-changed"
              ? Effect.sync(() => {
                  refused++;
                }).pipe(
                  Effect.andThen(
                    Effect.fail(new EmailError({ reason: "dispatch_failed", cause: 403 })),
                  ),
                )
              : inner.send(input),
        };
      }),
    ).pipe(Layer.provide(email.layer));
    return Effect.gen(function* () {
      const auth = createAuthService(baseConfig);
      const profile = yield* registerWithPasskey(auth, "ec-refuse@example.com", "ecrefuse");
      const token = yield* mintStepUpToken(auth, profile.accountId, "otp", "email_change");
      const request = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-refuse-new@example.com",
        () => email.recorded(),
      );
      const result = yield* completeSettled(auth, profile, request, token);
      expect(result.email).toBe("ec-refuse-new@example.com");
      expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
      expect(refused).toBe(1);
    }).pipe(Effect.provide(Layer.merge(base, refusingNotice)));
  });

  it.effect(
    "a change on record whose commit reported a failure is mailed once and answered on retry",
    () => {
      const { layer, captured, sqlite } = makeEmailCapture();
      return Effect.gen(function* () {
        const { auth, profile, stepUpToken } = yield* setup(
          "ec-ambig@example.com",
          "ecambig",
          captured,
        );
        const request = yield* confirmedEmailChange(
          auth,
          profile.accountId,
          "ec-ambig-new@example.com",
          captured.recorded,
        );
        sqlite.exec(
          `CREATE TRIGGER ec_event_fault BEFORE INSERT ON security_events
           BEGIN SELECT RAISE(ABORT, 'simulated failure after the change is on record'); END;`,
        );

        const err = yield* Effect.flip(completeSettled(auth, profile, request, stepUpToken));
        expect(err._tag).toBe("DatabaseError");
        const row = sqlite
          .query("SELECT email FROM accounts WHERE id = ?")
          .get(profile.accountId) as { email: string };
        expect(row.email).toBe("ec-ambig-new@example.com");
        expect(recipientsOf(captured.notices())).toEqual(["ec-ambig@example.com"]);
        expect(changeEventsOf(sqlite, profile.accountId)).toBe(0);

        sqlite.exec("DROP TRIGGER ec_event_fault");
        const again = yield* stepUpThroughService(
          auth,
          profile.accountId,
          "email_change",
          captured.recorded,
        );
        const retried = yield* completeSettled(auth, profile, request, again);
        expect(retried.email).toBe("ec-ambig-new@example.com");
        const changes = sqlite
          .query("SELECT count(*) AS n FROM email_changes WHERE account_id = ?")
          .get(profile.accountId) as { n: number };
        expect(changes.n).toBe(1);
        expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
        expect(recipientsOf(captured.notices())).toEqual(["ec-ambig@example.com"]);

        const third = yield* stepUpThroughService(
          auth,
          profile.accountId,
          "email_change",
          captured.recorded,
        );
        const refused = yield* Effect.flip(completeSettled(auth, profile, request, third));
        expect(refused._tag).toBe("AuthError");
        expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
        expect(captured.notices()).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    },
  );
});

describe("a retry that meets its own earlier commit", () => {
  const OLD = "ec-late@example.com";
  const NEW = "ec-late-new@example.com";

  const answered = { _tag: "Success", success: { email: NEW } };
  const failed = { _tag: "Failure", failure: { _tag: "DatabaseError" } };

  for (const [name, earlier, at, fault, outcome, events] of [
    [
      "is answered as the change it is when its own record is already there",
      0,
      /^update "accounts" set "email"/,
      null,
      answered,
      1,
    ],
    [
      "is answered as the change it is when that commit was the week's last change",
      1,
      /^update "accounts" set "email"/,
      null,
      answered,
      1,
    ],
    [
      "is answered as the change it is when that commit lands before the retry counts the week's changes",
      1,
      /^select "email" from "accounts"/,
      null,
      answered,
      1,
    ],
    [
      "fails when the database does",
      0,
      /^select "email" from "accounts"/,
      `CREATE TRIGGER fail_record BEFORE INSERT ON email_changes
         BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      failed,
      0,
    ],
  ] as const) {
    it.live(`${name}, and tells the old address once`, () => {
      const { db, sqlite, email } = createTestLayerWithSqlite();
      const held = holdQueries(db);
      const layer = Layer.merge(Layer.succeed(Db, { db: held.db }), email.layer);
      const notices = () => email.recorded().filter((e) => e.template === "email-changed");
      return Effect.gen(function* () {
        const auth = createAuthService(baseConfig);
        const profile = yield* registerWithPasskey(auth, OLD, "eclate");
        const { accountId } = profile;
        for (let n = 0; n < earlier; n += 1) {
          sqlite.run(
            `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
           VALUES (?, ?, 'was@example.com', 'is@example.com', ?)`,
            [`ech_earlier_${n}`, accountId, toEpochSeconds(now())],
          );
        }
        const stepUp = mintStepUpToken(auth, accountId, "otp", "email_change");
        const code = yield* confirmedEmailChange(auth, accountId, NEW, () => email.recorded());
        const asked: string[] = [];
        const complete = (token: string) =>
          settle(
            auth.completeEmailChange(
              accountId,
              profile.id,
              code.requestId,
              code.claimSecret,
              token,
              NO_LIVE_SESSION,
              undefined,
              (id) => Effect.sync(() => void asked.push(id)),
            ),
          );

        sqlite.run(
          `CREATE TRIGGER fail_event BEFORE INSERT ON security_events
         BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
        );
        expect((yield* Effect.flip(complete(yield* stepUp)))._tag).toBe("DatabaseError");
        sqlite.run("DROP TRIGGER fail_event");
        const stored = sqlite
          .query<{ id: string; completed_at: number }, [string]>(
            "SELECT id, completed_at FROM email_changes WHERE new_email = ?",
          )
          .get(NEW)!;
        const setEmail = (address: string) =>
          sqlite.run("UPDATE accounts SET email = ? WHERE id = ?", [address, accountId]);
        sqlite.run("DELETE FROM email_changes WHERE id = ?", [stored.id]);
        setEmail(OLD);
        const before = notices().length;
        asked.length = 0;

        const token = yield* stepUp;
        const step = held.hold(at);
        const retry = yield* Effect.forkChild(Effect.result(complete(token)));
        yield* Effect.promise(() => step.reached);
        setEmail(NEW);
        sqlite.run(
          `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
         VALUES (?, ?, ?, ?, ?)`,
          [stored.id, accountId, OLD, NEW, stored.completed_at],
        );
        if (fault !== null) sqlite.run(fault);
        step.release();

        expect(yield* Fiber.join(retry)).toMatchObject(outcome);
        expect(asked).toEqual([accountId]);
        expect(recipientsOf(notices().slice(before))).toEqual([OLD]);
        expect(changeEventsOf(sqlite, accountId)).toBe(events);
      }).pipe(Effect.provide(layer));
    });
  }
});

describe("the 2-per-7-days cap under concurrent completions", () => {
  function makeHeldEmailCapture() {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const held = holdQueries(db);
    return {
      layer: Layer.merge(Layer.succeed(Db, { db: held.db }), email.layer),
      sqlite,
      hold: held.hold,
      recorded: () => email.recorded(),
      notices: () => email.recorded().filter((e) => e.template === "email-changed"),
    };
  }

  const seedOneChange = (sqlite: ReturnType<typeof makeHeldEmailCapture>["sqlite"], id: string) =>
    sqlite
      .query(
        `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(`ech_seed_${id}`, id, "seed-old@example.com", "seed-new@example.com", nowSec());

  const nowSec = () => toEpochSeconds(now());

  const changesOf = (
    sqlite: ReturnType<typeof makeHeldEmailCapture>["sqlite"],
    accountId: string,
  ): string[] =>
    (
      sqlite
        .query("SELECT new_email FROM email_changes WHERE account_id = ? ORDER BY new_email")
        .all(accountId) as { new_email: string }[]
    ).map((row) => row.new_email);

  const emailOf = (sqlite: ReturnType<typeof makeHeldEmailCapture>["sqlite"], accountId: string) =>
    (sqlite.query("SELECT email FROM accounts WHERE id = ?").get(accountId) as { email: string })
      .email;

  it.live("a completion that counted one change is refused once another has committed", () => {
    const { layer, sqlite, hold, recorded, notices } = makeHeldEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService(baseConfig);
      const profile = yield* registerWithPasskey(auth, "ec-edge@example.com", "ecedge");
      seedOneChange(sqlite, profile.accountId);
      const [tokenA, tokenB] = yield* Effect.all(
        [0, 1].map(() => mintStepUpToken(auth, profile.accountId, "otp", "email_change")),
      );

      const codeA = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-edge-a@example.com",
        recorded,
      );
      const commitA = hold(/^update "accounts" set "email"/);
      const a = yield* Effect.forkChild(
        Effect.result(completeSettled(auth, profile, codeA, tokenA!)),
      );
      yield* Effect.promise(() => commitA.reached);

      const codeB = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-edge-b@example.com",
        recorded,
      );
      const b = yield* completeSettled(auth, profile, codeB, tokenB!);
      expect(b.email).toBe("ec-edge-b@example.com");
      const later = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        b.email,
        profile.handle,
        profile.displayName,
      );

      commitA.release();
      const outcome = yield* Fiber.join(a);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") {
        expect(outcome.failure._tag).toBe("AuthError");
        expect(outcome.failure.message).toMatch(/limit reached/i);
      }
      expect(changesOf(sqlite, profile.accountId)).toEqual([
        "ec-edge-b@example.com",
        "seed-new@example.com",
      ]);
      expect(emailOf(sqlite, profile.accountId)).toBe("ec-edge-b@example.com");
      yield* auth.verifyRefreshToken(later.refreshToken);
      expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
      expect(recipientsOf(notices())).toEqual(["ec-edge@example.com"]);
    }).pipe(Effect.provide(layer));
  });

  it.live("a completion whose preflight address was since replaced is refused", () => {
    const { layer, sqlite, hold, recorded, notices } = makeHeldEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService(baseConfig);
      const profile = yield* registerWithPasskey(auth, "ec-stale@example.com", "ecstale");
      const [tokenA, tokenB] = yield* Effect.all(
        [0, 1].map(() => mintStepUpToken(auth, profile.accountId, "otp", "email_change")),
      );

      const codeA = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-stale-a@example.com",
        recorded,
      );
      const commitA = hold(/^update "accounts" set "email"/);
      const a = yield* Effect.forkChild(
        Effect.result(completeSettled(auth, profile, codeA, tokenA!)),
      );
      yield* Effect.promise(() => commitA.reached);

      const codeB = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-stale-b@example.com",
        recorded,
      );
      yield* completeSettled(auth, profile, codeB, tokenB!);

      commitA.release();
      const outcome = yield* Fiber.join(a);
      expect(outcome._tag).toBe("Failure");
      expect(emailOf(sqlite, profile.accountId)).toBe("ec-stale-b@example.com");
      expect(changesOf(sqlite, profile.accountId)).toEqual(["ec-stale-b@example.com"]);
      expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
      expect(recipientsOf(notices())).toEqual(["ec-stale@example.com"]);
    }).pipe(Effect.provide(layer));
  });

  it.live("a recorded change whose commit then failed is mailed after a later change", () => {
    const { layer, sqlite, hold, recorded, notices } = makeHeldEmailCapture();
    return Effect.gen(function* () {
      const auth = createAuthService(baseConfig);
      const profile = yield* registerWithPasskey(auth, "ec-later@example.com", "eclater");
      const device = yield* mintingSession(profile.accountId);
      const [tokenA, tokenB] = yield* Effect.all(
        [0, 1].map(() => auth.issueStepUpToken(device, "otp", "email_change")),
      );

      const codeA = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-later-a@example.com",
        recorded,
      );
      const eventA = hold(/^insert into "security_events"/);
      const a = yield* Effect.forkChild(
        Effect.result(
          completeSettled(auth, profile, codeA, tokenA!, undefined, device.sessionHash),
        ),
      );
      yield* Effect.promise(() => eventA.reached);

      const codeB = yield* confirmedEmailChange(
        auth,
        profile.accountId,
        "ec-later-b@example.com",
        recorded,
      );
      yield* completeSettled(auth, profile, codeB, tokenB!, undefined, device.sessionHash);

      sqlite.exec(
        `CREATE TRIGGER ec_later_fault BEFORE INSERT ON security_events
         BEGIN SELECT RAISE(ABORT, 'simulated failure after the change is on record'); END;`,
      );
      eventA.release();
      const outcome = yield* Fiber.join(a);
      expect(outcome._tag).toBe("Failure");
      expect(emailOf(sqlite, profile.accountId)).toBe("ec-later-b@example.com");
      expect(recipientsOf(notices())).toEqual(["ec-later-a@example.com", "ec-later@example.com"]);
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "when two commits' statements interleave, the address that stands is the one recorded",
    () => {
      const { layer, sqlite, hold, recorded, notices } = makeHeldEmailCapture();
      return Effect.gen(function* () {
        const auth = createAuthService(baseConfig);
        const profile = yield* registerWithPasskey(auth, "ec-weave@example.com", "ecweave");
        seedOneChange(sqlite, profile.accountId);
        const [tokenA, tokenB] = yield* Effect.all(
          [0, 1].map(() => mintStepUpToken(auth, profile.accountId, "otp", "email_change")),
        );

        const codeA = yield* confirmedEmailChange(
          auth,
          profile.accountId,
          "ec-weave-a@example.com",
          recorded,
        );
        const recordA = hold(/^insert into "email_changes"/);
        const a = yield* Effect.forkChild(
          Effect.result(completeSettled(auth, profile, codeA, tokenA!)),
        );
        yield* Effect.promise(() => recordA.reached);

        const codeB = yield* confirmedEmailChange(
          auth,
          profile.accountId,
          "ec-weave-b@example.com",
          recorded,
        );
        const recordB = hold(/^insert into "email_changes"/);
        const b = yield* Effect.forkChild(
          Effect.result(completeSettled(auth, profile, codeB, tokenB!)),
        );
        yield* Effect.promise(() => recordB.reached);

        recordA.release();
        const outcomeA = yield* Fiber.join(a);
        recordB.release();
        const outcomeB = yield* Fiber.join(b);

        expect(outcomeA._tag).toBe("Failure");
        if (outcomeA._tag === "Failure") expect(outcomeA.failure._tag).toBe("AuthError");
        expect(outcomeB._tag).toBe("Success");
        if (outcomeB._tag === "Success")
          expect(outcomeB.success.email).toBe("ec-weave-b@example.com");
        expect(emailOf(sqlite, profile.accountId)).toBe("ec-weave-b@example.com");
        expect(changesOf(sqlite, profile.accountId)).toEqual([
          "ec-weave-b@example.com",
          "seed-new@example.com",
        ]);
        expect(changeEventsOf(sqlite, profile.accountId)).toBe(1);
        expect(notices()).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    },
  );
});
