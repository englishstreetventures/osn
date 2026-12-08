import { it, expect, describe } from "@effect/vitest";
import type { CoordinationNamespace } from "@shared/coordination";
import { makeLogEmailLive } from "@shared/email";
import { Effect, Layer } from "effect";
import { beforeAll, vi } from "vitest";

import { CurrentBackgroundSink } from "../../src/lib/background";
import { createIssuerNetwork } from "../../src/services/auth/email-verification-network";
import { settle } from "../helpers/background";
import { createFakeIssuer } from "../helpers/email-verification";
import { signUpCaller } from "../helpers/passkey-row";
import { linksTo } from "../helpers/registration";

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => ({
      verified: true,
      registrationInfo: {
        credential: {
          id: `cred-${Math.random().toString(16).slice(2, 12)}`,
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: undefined,
        },
        aaguid: "00000000-0000-0000-0000-000000000000",
        credentialBackedUp: false,
        credentialDeviceType: "singleDevice",
      },
    })),
  };
});

const { createDurableCoordination } = await import("../../src/lib/coordination/durable");
const { createAuthService } = await import("../../src/services/auth");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createFakeNamespace } = await import("../helpers/coordination-namespace");
const { createCapturingTestLayer, createTestLayer } = await import("../helpers/db");

let base: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  base = await makeTestAuthConfig();
});

const SEND_LIMIT_STORES = [
  "auth.registration_send_cap",
  "registration_link_lockout",
  "auth.registration_first_link_cap",
];

function holdingSendLimits(ns: CoordinationNamespace) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const wrapped: CoordinationNamespace = {
    getByName(name, options) {
      const stub = ns.getByName(name, options);
      if (!SEND_LIMIT_STORES.some((store) => name.startsWith(`${store}:`))) return stub;
      const later =
        <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
        (...args: A) =>
          gate.then(() => run(...args));
      return {
        ...stub,
        increment: later(stub.increment.bind(stub)),
        count: later(stub.count.bind(stub)),
        read: later(stub.read.bind(stub)),
        write: later(stub.write.bind(stub)),
        remove: later(stub.remove.bind(stub)),
      };
    },
  };
  return { ns: wrapped, release };
}

function harness() {
  const fake = createFakeNamespace();
  const limits = holdingSendLimits(fake.ns);
  const bundle = createDurableCoordination(limits.ns, () => {});
  const auth = createAuthService({
    ...base,
    ceremonyStores: bundle.ceremonyStores,
    registrationSendCap: bundle.registrationSendCap,
    registrationLinkLockoutStore: bundle.registrationLinkLockoutStore,
    registrationFirstLinkCap: bundle.registrationFirstLinkCap,
  });
  const email = makeLogEmailLive();
  const pending: Promise<unknown>[] = [];
  const sink = Layer.succeed(CurrentBackgroundSink, {
    add: (work: Promise<unknown>) => {
      pending.push(work);
    },
  });
  const layer = Layer.mergeAll(createTestLayer(), email.layer, sink);
  const record = <A, E extends { readonly _tag: string }, R>(run: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const from = fake.calls.length;
      const result = yield* Effect.result(run);
      return {
        ops: fake.calls.slice(from).map((call) => `${call.store}.${call.op}`),
        outcome: result._tag === "Success" ? "ok" : result.failure._tag,
      };
    });
  const sendLimitCalls = () =>
    Effect.gen(function* () {
      limits.release();
      for (let seen = -1; seen !== pending.length;) {
        seen = pending.length;
        yield* Effect.promise(() => Promise.all(pending));
      }
      return fake.calls.filter((call) => SEND_LIMIT_STORES.includes(call.store)).length;
    });
  const entry = (requestId: string) =>
    Effect.promise(() => bundle.ceremonyStores.emailLinks.get(requestId));
  return { fake, auth, layer, record, recorded: () => email.recorded(), sendLimitCalls, entry };
}

const fakeAttestation = () =>
  ({ id: "x", rawId: "x", response: {}, type: "public-key", clientExtensionResults: {} }) as never;

describe("POST /login/passkey/begin with an identifier", () => {
  it.live(
    "makes the same calls whether the identifier has passkeys, has none, or names nobody",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        const withKey = yield* h.auth.registerProfile("seq-pk@example.com", "seqpk");
        yield* h.auth.beginPasskeyRegistration(
          withKey.accountId,
          undefined,
          yield* signUpCaller(withKey.accountId),
        );
        yield* h.auth.completePasskeyRegistration(withKey.accountId, fakeAttestation(), null);
        yield* h.auth.registerProfile("seq-nopk@example.com", "seqnopk");

        const real = yield* h.record(h.auth.beginPasskeyLogin("seqpk"));
        const none = yield* h.record(h.auth.beginPasskeyLogin("seqnopk"));
        const nobody = yield* h.record(h.auth.beginPasskeyLogin("seq-pknobody@example.com"));

        expect(real).toEqual({ ops: ["login_challenge.write"], outcome: "ok" });
        expect(none).toEqual(real);
        expect(nobody).toEqual(real);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("makes the same calls for an address typed in capitals, whoever it names", () => {
    const h = harness();
    return Effect.gen(function* () {
      const withKey = yield* h.auth.registerProfile("seq-pkcaps@example.com", "seqpkcaps");
      yield* h.auth.beginPasskeyRegistration(
        withKey.accountId,
        undefined,
        yield* signUpCaller(withKey.accountId),
      );
      yield* h.auth.completePasskeyRegistration(withKey.accountId, fakeAttestation(), null);

      const real = yield* h.record(h.auth.beginPasskeyLogin("SEQ-PkCaps@Example.com"));
      const nobody = yield* h.record(h.auth.beginPasskeyLogin("SEQ-PkCapsNobody@Example.com"));

      expect(real).toEqual({ ops: ["login_challenge.write"], outcome: "ok" });
      expect(nobody).toEqual(real);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("fails on every branch alike while every store call fails", () => {
    const h = harness();
    return Effect.gen(function* () {
      const withKey = yield* h.auth.registerProfile("seq-pkdown@example.com", "seqpkdown");
      yield* h.auth.beginPasskeyRegistration(
        withKey.accountId,
        undefined,
        yield* signUpCaller(withKey.accountId),
      );
      yield* h.auth.completePasskeyRegistration(withKey.accountId, fakeAttestation(), null);
      h.fake.failWhen(() => true);

      const real = yield* h.record(h.auth.beginPasskeyLogin("seqpkdown"));
      const nobody = yield* h.record(h.auth.beginPasskeyLogin("seq-pkgone@example.com"));

      expect(real).toEqual({ ops: ["login_challenge.write"], outcome: "CoordinationError" });
      expect(nobody).toEqual(real);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("POST /login/passkey/complete with an identifier", () => {
  it.live(
    "makes the same calls and statements refusing a stranger's credential, whoever the identifier names",
    () => {
      const fake = createFakeNamespace();
      const bundle = createDurableCoordination(fake.ns, () => {});
      const auth = createAuthService({ ...base, ceremonyStores: bundle.ceremonyStores });
      const database = createCapturingTestLayer();
      const record = <A, E extends { readonly _tag: string }, R>(run: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const from = fake.calls.length;
          const fromStatement = database.captured.length;
          const result = yield* Effect.result(run);
          return {
            ops: fake.calls.slice(from).map((call) => `${call.store}.${call.op}`),
            statements: database.captured.slice(fromStatement).map((statement) => statement.sql),
            outcome: result._tag === "Success" ? "ok" : result.failure._tag,
          };
        });
      const stranger = {
        id: "not-a-stored-credential",
        rawId: "not-a-stored-credential",
        response: {},
        type: "public-key",
        clientExtensionResults: {},
      } as never;
      return Effect.gen(function* () {
        const withKey = yield* auth.registerProfile("seq-pkc@example.com", "seqpkc");
        yield* auth.beginPasskeyRegistration(
          withKey.accountId,
          undefined,
          yield* signUpCaller(withKey.accountId),
        );
        yield* auth.completePasskeyRegistration(withKey.accountId, fakeAttestation(), null);

        yield* auth.beginPasskeyLogin("SEQ-PKC@Example.com");
        yield* auth.beginPasskeyLogin("SEQ-PKCNobody@Example.com");
        const real = yield* record(
          auth.completePasskeyLoginDirect({
            identifier: "SEQ-PKC@Example.com",
            assertion: stranger,
          }),
        );
        const nobody = yield* record(
          auth.completePasskeyLoginDirect({
            identifier: "SEQ-PKCNobody@Example.com",
            assertion: stranger,
          }),
        );

        expect(real.outcome).toBe("AuthError");
        expect(real.statements).toHaveLength(1);
        expect(nobody).toEqual(real);
      }).pipe(Effect.provide(database.layer));
    },
  );
});

describe("POST /register/begin", () => {
  it.live(
    "makes the same calls whether the address is free, taken, or already pending, and reads the send limits only after answering a free one",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        yield* h.auth.registerProfile("seq-taken@example.com", "seqtaken");

        const free = yield* h.record(
          h.auth.beginRegistration("seq-free@example.com", "seqfree", "1990-01-01"),
        );
        const pending = yield* h.record(
          h.auth.beginRegistration("seq-free@example.com", "seqfree", "1990-01-01"),
        );
        const taken = yield* h.record(
          h.auth.beginRegistration("seq-taken@example.com", "seqother", "1990-01-01"),
        );

        expect(free).toEqual({
          ops: ["email_link.write", "pending_registration.swap"],
          outcome: "ok",
        });
        expect(pending).toEqual(free);
        expect(taken).toEqual(free);
        expect(yield* h.sendLimitCalls()).toBe(2);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("fails on every branch alike while every store call fails", () => {
    const h = harness();
    return Effect.gen(function* () {
      yield* h.auth.registerProfile("seq-taken2@example.com", "seqtaken2");
      h.fake.failWhen(() => true);

      const free = yield* h.record(
        h.auth.beginRegistration("seq-free2@example.com", "seqfree2", "1990-01-01"),
      );
      const taken = yield* h.record(
        h.auth.beginRegistration("seq-taken2@example.com", "seqother2", "1990-01-01"),
      );

      expect(free).toEqual({ ops: ["email_link.write"], outcome: "CoordinationError" });
      expect(taken).toEqual(free);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("POST /register/begin with `previous`", () => {
  const AFTER_READ = ["email_link.read", "email_link.write", "pending_registration.swap"];

  it.live(
    "retires nothing, and makes the same calls, for another address, a wrong secret, an unknown request or the claim secret, whatever the address",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        yield* h.auth.registerProfile("seq-prev-taken@example.com", "seqprevtaken");
        const live = yield* h.auth.beginRegistration(
          "seq-prev@example.com",
          "seqprev",
          "1990-01-01",
        );
        const decoy = yield* h.auth.beginRegistration(
          "seq-prev-taken@example.com",
          "seqprevother",
          "1990-01-01",
        );
        const bare = yield* h.auth.beginRegistration(
          "seq-prev-bare@example.com",
          "seqprevbare",
          "1990-01-01",
        );
        const tries = [
          [
            "seq-prev-elsewhere@example.com",
            { requestId: live.requestId, retireSecret: live.retireSecret },
          ],
          [
            "seq-prev-elsewhere2@example.com",
            { requestId: decoy.requestId, retireSecret: decoy.retireSecret },
          ],
          ["seq-prev@example.com", { requestId: live.requestId, retireSecret: "0".repeat(64) }],
          [
            "seq-prev-taken@example.com",
            { requestId: decoy.requestId, retireSecret: "0".repeat(64) },
          ],
          [
            "seq-prev@example.com",
            { requestId: "signup_0123456789ab", retireSecret: live.retireSecret },
          ],
          ["seq-prev@example.com", { requestId: live.requestId, retireSecret: live.claimSecret }],
          [
            "seq-prev-taken@example.com",
            { requestId: decoy.requestId, retireSecret: decoy.claimSecret },
          ],
        ] as const;
        for (const [n, [address, previous]] of tries.entries()) {
          const run = yield* h.record(
            h.auth.beginRegistration(address, `seqprev${n}`, "1990-01-01", undefined, previous),
          );
          expect(run).toEqual({ ops: AFTER_READ, outcome: "ok" });
          const answered = yield* h.auth.beginRegistration(
            address,
            `seqprevagain${n}`,
            "1990-01-01",
            undefined,
            previous,
          );
          expect(Object.keys(answered).toSorted()).toEqual(Object.keys(bare).toSorted());
        }
        expect((yield* h.entry(live.requestId))?.status).toBe("pending");
        expect((yield* h.entry(decoy.requestId))?.status).toBe("pending");
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live(
    "retires a free address's request, a taken one's and a held one's for a begin for the same address, with the same calls",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        yield* h.auth.registerProfile("seq-ret-taken@example.com", "seqrettaken");
        const free = yield* h.auth.beginRegistration("seq-ret@example.com", "seqret", "1990-01-01");
        const taken = yield* h.auth.beginRegistration(
          "seq-ret-taken@example.com",
          "seqretother",
          "1990-01-01",
        );
        const holder = yield* h.auth.beginRegistration(
          "seq-held@example.com",
          "seqheld",
          "1990-01-01",
        );
        const held = yield* h.auth.beginRegistration(
          "seq-held@example.com",
          "seqheldtwo",
          "1990-01-01",
        );

        const runs = [];
        for (const [n, [address, begun]] of (
          [
            ["seq-held@example.com", held],
            ["seq-ret-taken@example.com", taken],
            ["seq-ret@example.com", free],
          ] as const
        ).entries()) {
          runs.push(
            yield* h.record(
              h.auth.beginRegistration(address, `seqretnext${n}`, "1990-01-01", undefined, {
                requestId: begun.requestId,
                retireSecret: begun.retireSecret,
              }),
            ),
          );
        }
        expect(runs[1]).toEqual(runs[0]);
        expect(runs[2]).toEqual(runs[0]);
        expect(runs[0]!.outcome).toBe("ok");
        expect(runs[0]!.ops).not.toEqual(AFTER_READ);
        for (const begun of [held, taken, free]) expect(yield* h.entry(begun.requestId)).toBeNull();
        expect((yield* h.entry(holder.requestId))?.status).toBe("pending");
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("a send-limit store that cannot answer", () => {
  it.live("mails nothing for a begin when the lockout store fails", () => {
    const h = harness();
    return Effect.gen(function* () {
      h.fake.failWhen((call) => call.store === "registration_link_lockout");
      yield* h.auth.beginRegistration("seq-lockdown@example.com", "seqlockdown", "1990-01-01");

      expect(yield* h.sendLimitCalls()).toBe(1);
      expect(linksTo(h.recorded(), "seq-lockdown@example.com")).toHaveLength(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("mails nothing for a Resend when the send cap fails, though the first link went", () => {
    const h = harness();
    return Effect.gen(function* () {
      const begun = yield* h.auth.beginRegistration(
        "seq-capdown@example.com",
        "seqcapdown",
        "1990-01-01",
      );
      yield* h.sendLimitCalls();
      expect(linksTo(h.recorded(), "seq-capdown@example.com")).toHaveLength(1);

      h.fake.failWhen((call) => call.store === "auth.registration_send_cap");
      yield* h.auth.resendRegistration(begun.requestId, begun.claimSecret);
      expect(yield* h.sendLimitCalls()).toBe(4);
      expect(linksTo(h.recorded(), "seq-capdown@example.com")).toHaveLength(1);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("POST /register/:requestId/resend", () => {
  it.live(
    "makes the same calls for a free address's request, a taken one's, and one whose address another sign-up holds or held",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        yield* h.auth.registerProfile("seq-rtaken@example.com", "seqrtaken");
        const free = yield* h.auth.beginRegistration(
          "seq-rfree@example.com",
          "seqrfree",
          "1990-01-01",
        );
        const taken = yield* h.auth.beginRegistration(
          "seq-rtaken@example.com",
          "seqrother",
          "1990-01-01",
        );
        const holder = yield* h.auth.beginRegistration(
          "seq-rheld@example.com",
          "seqrholder",
          "1990-01-01",
        );
        const held = yield* h.auth.beginRegistration(
          "seq-rheld@example.com",
          "seqrheld",
          "1990-01-01",
        );

        const freeResend = yield* h.record(
          h.auth.resendRegistration(free.requestId, free.claimSecret),
        );
        const takenResend = yield* h.record(
          h.auth.resendRegistration(taken.requestId, taken.claimSecret),
        );
        const heldResend = yield* h.record(
          h.auth.resendRegistration(held.requestId, held.claimSecret),
        );
        const declined = yield* h.auth.beginRegistration(
          "seq-rdeclined@example.com",
          "seqrdeclined",
          "1990-01-01",
        );
        yield* h.sendLimitCalls();
        const declinedLink = linksTo(h.recorded(), "seq-rdeclined@example.com")[0]!;
        yield* h.auth.confirmEmailLink(declined.requestId, {
          linkSecret: declinedLink.linkSecret,
          pairingPick: "none",
        });
        const declinedResend = yield* h.record(
          h.auth.resendRegistration(declined.requestId, declined.claimSecret),
        );
        const declinedPoll = yield* h.record(
          h.auth.registrationStatus(declined.requestId, declined.claimSecret),
        );
        const takenPoll = yield* h.record(
          h.auth.registrationStatus(taken.requestId, taken.claimSecret),
        );
        yield* h.auth.beginRegistration(
          "seq-rheld-2@example.com",
          "seqrholder",
          "1990-01-01",
          undefined,
          { requestId: holder.requestId, retireSecret: holder.retireSecret },
        );
        const parkingResend = yield* h.record(
          h.auth.resendRegistration(held.requestId, held.claimSecret),
        );

        expect(freeResend).toEqual({
          ops: [
            "email_link.read",
            "email_link.swap",
            "pending_registration.swap",
            "pending_registration.read",
          ],
          outcome: "ok",
        });
        expect(takenResend).toEqual(freeResend);
        expect(heldResend).toEqual(freeResend);
        expect(parkingResend).toEqual(freeResend);
        expect(declinedResend).toEqual(freeResend);
        expect(declinedPoll).toEqual({ ops: ["email_link.read"], outcome: "ok" });
        expect(takenPoll).toEqual(declinedPoll);
        expect(linksTo(h.recorded(), "seq-rdeclined@example.com")).toHaveLength(1);
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("an ending whose writes the store fails", () => {
  const begunWithLink = (h: ReturnType<typeof harness>, address: string, handle: string) =>
    Effect.gen(function* () {
      const begun = yield* h.auth.beginRegistration(address, handle, "1990-01-01");
      yield* h.sendLimitCalls();
      const link = linksTo(h.recorded(), address)[0]!;
      const wrong = String(Number(begun.pairingCode) === 99 ? 10 : Number(begun.pairingCode) + 1);
      return { begun, link, wrong };
    });
  const strikes = (h: ReturnType<typeof harness>) =>
    h.fake.calls.filter(
      (call) => call.store === "registration_link_lockout" && call.op === "increment",
    ).length;
  const swaps = (call: { store: string; op: string }) =>
    call.store === "email_link" && call.op === "swap";

  it.live("a mark that fails once is written by the retry: the request is ended", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { begun, link, wrong } = yield* begunWithLink(h, "seq-once@example.com", "seqonce");
      let failed = 0;
      h.fake.failWhen((call) => swaps(call) && failed++ === 0);
      const answer = yield* h.auth.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: wrong,
      });
      h.fake.failWhen(null);
      expect(answer).toBe("expired");
      expect(strikes(h)).toBe(1);
      expect((yield* h.entry(begun.requestId))?.status).toBe("ended");
      expect(yield* h.auth.registrationStatus(begun.requestId, begun.claimSecret)).toEqual({
        status: "pending",
        pairingCode: begun.pairingCode,
      });
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "a mark that fails twice deletes the request: the right pick then reads as unknown",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        const { begun, link, wrong } = yield* begunWithLink(
          h,
          "seq-twice@example.com",
          "seqtwice2",
        );
        h.fake.failWhen(swaps);
        const answer = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: wrong,
        });
        h.fake.failWhen(null);
        expect(answer).toBe("expired");
        expect(strikes(h)).toBe(1);
        expect(yield* h.entry(begun.requestId)).toBeNull();
        const right = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: begun.pairingCode,
        });
        expect(right).toBe("expired");
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live(
    "a mark and a delete that both fail refuse the request: no pick or claim succeeds",
    () => {
      const h = harness();
      const address = "seq-stuck@example.com";
      return Effect.gen(function* () {
        const { begun, link, wrong } = yield* begunWithLink(h, address, "seqstuck");
        yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: begun.pairingCode,
        });
        h.fake.failWhen(
          (call) => call.store === "email_link" && (call.op === "swap" || call.op === "remove"),
        );
        const answer = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: wrong,
        });
        h.fake.failWhen(null);
        expect(answer).toBe("expired");
        expect(strikes(h)).toBe(1);
        expect((yield* h.entry(begun.requestId))?.status).toBe("confirmed");

        const right = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: begun.pairingCode,
        });
        expect(right).toBe("expired");
        expect(
          yield* settle(h.auth.registrationStatus(begun.requestId, begun.claimSecret)),
        ).toEqual({
          status: "expired",
        });
        expect(yield* h.auth.findProfileByEmail(address)).toBeNull();
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live(
    "a decline whose mark and delete both fail is refused, and so is every later pick",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        const { begun, link } = yield* begunWithLink(h, "seq-stuckdecline@example.com", "seqsd");
        h.fake.failWhen(
          (call) => call.store === "email_link" && (call.op === "swap" || call.op === "remove"),
        );
        const answer = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: "none",
        });
        h.fake.failWhen(null);
        expect(answer).toBe("expired");
        const right = yield* h.auth.confirmEmailLink(link.requestId, {
          linkSecret: link.linkSecret,
          pairingPick: begun.pairingCode,
        });
        expect(right).toBe("expired");
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("POST /register/begin, twice at once for one address", () => {
  const meetingAtPendingRegistrations = (
    ns: CoordinationNamespace,
    n: number,
  ): CoordinationNamespace => {
    const waiting: (() => void)[] = [];
    const meet = () =>
      new Promise<void>((resolve) => {
        if (waiting.length >= n) return resolve();
        waiting.push(resolve);
        if (waiting.length === n) for (const release of waiting) release();
      });
    return {
      getByName(name, options) {
        const stub = ns.getByName(name, options);
        if (!name.startsWith("pending_registration:")) return stub;
        const held =
          <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
          (...args: A) =>
            meet().then(() => run(...args));
        return {
          increment: held(stub.increment.bind(stub)),
          count: held(stub.count.bind(stub)),
          read: held(stub.read.bind(stub)),
          write: held(stub.write.bind(stub)),
          remove: held(stub.remove.bind(stub)),
          claim: held(stub.claim.bind(stub)),
          guess: held(stub.guess.bind(stub)),
          take: held(stub.take.bind(stub)),
          swap: held(stub.swap.bind(stub)),
        };
      },
    };
  };

  it.live("sends one link", () => {
    const fake = createFakeNamespace();
    const bundle = createDurableCoordination(meetingAtPendingRegistrations(fake.ns, 2), () => {});
    const auth = createAuthService({ ...base, ceremonyStores: bundle.ceremonyStores });
    const email = makeLogEmailLive();
    return Effect.gen(function* () {
      const both = yield* settle(
        Effect.all(
          [
            auth.beginRegistration("seq-twice@example.com", "seqtwice", "1990-01-01"),
            auth.beginRegistration("seq-twice@example.com", "seqtwice", "1990-01-01"),
          ],
          { concurrency: "unbounded" },
        ),
      );
      expect(both.map((answer) => answer.requestId)).toHaveLength(2);
      expect(email.recorded()).toHaveLength(1);
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
  });
});

describe("POST /register/begin with a browser token that verifies", () => {
  it.live("makes the same calls whether the address is free, taken, or already pending", () => {
    const fake = createFakeNamespace();
    const bundle = createDurableCoordination(fake.ns, () => {});
    const email = makeLogEmailLive();
    return Effect.gen(function* () {
      const issuer = yield* Effect.promise(() => createFakeIssuer());
      const auth = createAuthService({
        ...base,
        origin: "http://localhost:5173",
        ceremonyStores: bundle.ceremonyStores,
        registrationSendCap: bundle.registrationSendCap,
        registrationLinkLockoutStore: bundle.registrationLinkLockoutStore,
        emailVerificationNonceClaims: bundle.emailVerificationNonceClaims,
        emailVerification: { network: createIssuerNetwork(issuer.fetch) },
      });
      const tokenFor = (address: string) =>
        Effect.promise(async () => {
          const minted = auth.emailVerificationNonce();
          if (!minted) throw new Error("no nonce");
          const token = await issuer.mint({
            email: address,
            nonce: minted.nonce,
            aud: "http://localhost:5173",
          });
          return { emailVerificationToken: token, nonceSecret: minted.nonceSecret };
        });
      const begin = (address: string, handle: string) =>
        Effect.gen(function* () {
          const input = yield* tokenFor(address);
          const from = fake.calls.length;
          yield* settle(
            auth.beginRegistration(address, handle, "1990-01-01", undefined, undefined, input),
          );
          return fake.calls.slice(from).map((call) => `${call.store}.${call.op}`);
        });

      const takenAddress = `seq-vtaken@${issuer.domain}`;
      yield* auth.registerProfile(takenAddress, "seqvtaken");
      const freeAddress = `seq-vfree@${issuer.domain}`;

      const free = yield* begin(freeAddress, "seqvfree");
      const pending = yield* begin(freeAddress, "seqvfree");
      const taken = yield* begin(takenAddress, "seqvother");

      expect(free).toEqual([
        "email_verification_nonce.claim",
        "email_link.write",
        "pending_registration.swap",
        "email_link.swap",
      ]);
      expect(pending).toEqual(free);
      expect(taken).toEqual(free);
      expect(email.recorded()).toHaveLength(0);
    }).pipe(Effect.provide(Layer.merge(createTestLayer(), email.layer)));
  });
});

describe("POST /email-link/:requestId/confirm with wrong secrets", () => {
  it.live("makes the same calls on a taken address's request and a declined one's", () => {
    const h = harness();
    return Effect.gen(function* () {
      yield* h.auth.registerProfile("seq-wtaken@example.com", "seqwtaken");
      const declined = yield* h.auth.beginRegistration(
        "seq-wdeclined@example.com",
        "seqwdeclined",
        "1990-01-01",
      );
      yield* h.sendLimitCalls();
      const link = linksTo(h.recorded(), "seq-wdeclined@example.com")[0]!;
      yield* h.auth.confirmEmailLink(declined.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: "none",
      });
      const taken = yield* h.auth.beginRegistration(
        "seq-wtaken@example.com",
        "seqwtaken2",
        "1990-01-01",
      );
      const wrong = { linkSecret: "0".repeat(64), pairingPick: "10" };
      for (let n = 0; n < 7; n++) {
        const a = yield* h.record(h.auth.confirmEmailLink(declined.requestId, wrong));
        const b = yield* h.record(h.auth.confirmEmailLink(taken.requestId, wrong));
        expect(a).toEqual({ ops: ["email_link.guess"], outcome: "ok" });
        expect(b).toEqual(a);
      }
    }).pipe(Effect.provide(h.layer));
  });
});
