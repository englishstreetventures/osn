import { it, expect, describe } from "@effect/vitest";
import { deletionJobs, handleHolds } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { type EmailService, makeLogEmailLive } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Cause, Effect, Exit, Layer } from "effect";
import { afterEach, beforeAll, vi } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { hardDeleteAccount, requestErasure } from "../../src/services/account-erasure";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import { createOrganisationService } from "../../src/services/organisation";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { createTestLayer } from "../helpers/db";
import { everyAppDone } from "../helpers/deletion-apps";
import { latestLinkTo } from "../helpers/registration";

let config: AuthConfig;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

afterEach(() => {
  vi.useRealTimers();
});

const nowSec = () => toEpochSeconds(now());

describe("makeHeldHandleDigest", () => {
  it("gives every factory the same digest when no pepper is set", () => {
    expect(makeHeldHandleDigest(undefined)("someone")).toBe(
      makeHeldHandleDigest(undefined)("someone"),
    );
    expect(createAuthService(config).heldHandleDigest("someone")).toBe(
      createAuthService(config).heldHandleDigest("someone"),
    );
  });

  it("keys the digest with the pepper when one is set", () => {
    const pepper = "p".repeat(32);
    const peppered = makeHeldHandleDigest(pepper)("someone");
    expect(peppered).toMatch(/^[0-9a-f]{64}$/);
    expect(makeHeldHandleDigest(pepper)("someone")).toBe(peppered);
    expect(
      createAuthService({ ...config, sessionIpPepper: pepper }).heldHandleDigest("someone"),
    ).toBe(peppered);
    expect(makeHeldHandleDigest(undefined)("someone")).not.toBe(peppered);
  });
});

function makeSites() {
  const email = makeLogEmailLive();
  const registration = createAuthService(config);
  const profiles = createProfileService(createAuthService(config), {
    aiExpected: false,
    supportExpected: false,
  });
  const orgs = createOrganisationService({
    heldHandleDigest: createAuthService(config).heldHandleDigest,
  });
  return {
    registration,
    profiles,
    orgs,
    recorded: () => email.recorded(),
    layer: Layer.merge(createTestLayer(), email.layer),
  };
}

type Sites = ReturnType<typeof makeSites>;

const owner = (sites: Sites) => sites.registration.registerProfile("owner@example.com", "owner");

const outcome = <A, E extends { readonly _tag: string; readonly message?: string }, R>(
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.as("admitted"),
    Effect.catch((e) => Effect.succeed(`${e._tag}: ${e.message ?? ""}`)),
  );

const SITES: ReadonlyArray<{
  readonly site: string;
  readonly attempt: (
    sites: Sites,
    handle: string,
  ) => Effect.Effect<string, unknown, Db | EmailService>;
  readonly taken: string;
  readonly free: string;
}> = [
  {
    site: "registerProfile",
    attempt: (sites, handle) =>
      outcome(sites.registration.registerProfile("new@example.com", handle)),
    taken: "AuthError: Handle already taken",
    free: "admitted",
  },
  {
    site: "beginRegistration",
    attempt: (sites, handle) =>
      Effect.gen(function* () {
        const begun = yield* settle(
          sites.registration.beginRegistration("new@example.com", handle, "1990-01-01"),
        );
        const mailed = latestLinkTo(sites.recorded(), "new@example.com") !== null;
        return `${begun.requestId.startsWith("signup_") ? "answered" : "refused"}, ${mailed ? "mailed" : "not mailed"}`;
      }),
    taken: "answered, not mailed",
    free: "answered, mailed",
  },
  {
    site: "checkHandle",
    attempt: (sites, handle) =>
      sites.registration
        .checkHandle(handle)
        .pipe(Effect.map(({ available }) => `available: ${available}`)),
    taken: "available: false",
    free: "available: true",
  },
  {
    site: "createProfile",
    attempt: (sites, handle) =>
      Effect.gen(function* () {
        const { accountId } = yield* owner(sites);
        return yield* outcome(sites.profiles.createProfile(accountId, handle));
      }),
    taken: "AuthError: Handle already taken",
    free: "admitted",
  },
  {
    site: "createOrganisation",
    attempt: (sites, handle) =>
      Effect.gen(function* () {
        const { id } = yield* owner(sites);
        return yield* outcome(sites.orgs.createOrganisation(id, handle, "Someone"));
      }),
    taken: "OrgError: Handle unavailable",
    free: "admitted",
  },
];

const holdHandle = (
  handle: string,
  hold: { readonly accountId: string | null; readonly releaseAt: number | null },
) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(handleHolds).values({
        handle: makeHeldHandleDigest(undefined)(handle),
        accountId: hold.accountId,
        releaseAt: hold.releaseAt,
        createdAt: nowSec(),
      }),
    );
  });

describe.each(SITES)("a held handle at $site", ({ attempt, taken, free }) => {
  it.effect("answers a handle a profile has with the taken answer", () => {
    const sites = makeSites();
    return Effect.gen(function* () {
      yield* sites.registration.registerProfile("holder@example.com", "someone");
      expect(yield* attempt(sites, "someone")).toBe(taken);
    }).pipe(Effect.provide(sites.layer));
  });

  it.effect("is refused while the deletion that holds it is pending", () => {
    const sites = makeSites();
    return Effect.gen(function* () {
      const holder = yield* sites.registration.registerProfile("holder@example.com", "holder");
      yield* holdHandle("someone", { accountId: holder.accountId, releaseAt: null });
      expect(yield* attempt(sites, "someone")).toBe(taken);
    }).pipe(Effect.provide(sites.layer));
  });

  it.effect("is refused after the hard delete until its release", () => {
    const sites = makeSites();
    return Effect.gen(function* () {
      yield* holdHandle("someone", { accountId: null, releaseAt: nowSec() + 86_400 });
      expect(yield* attempt(sites, "someone")).toBe(taken);
    }).pipe(Effect.provide(sites.layer));
  });

  it.effect("is admitted from the second of its release", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(Temporal.Instant.from("2030-06-01T10:00:00.000Z").epochMilliseconds);
    const sites = makeSites();
    return Effect.gen(function* () {
      yield* holdHandle("someone", { accountId: null, releaseAt: nowSec() });
      expect(yield* attempt(sites, "someone")).toBe(free);
    }).pipe(Effect.provide(sites.layer));
  });
});

const SOFT_DELETED_AT = Temporal.Instant.from("2030-06-01T10:00:00.000Z");
const HARD_DELETED_AT = Temporal.Instant.from("2030-06-08T10:01:00.000Z");

const erasedHolder = (sites: Sites) =>
  Effect.gen(function* () {
    vi.setSystemTime(SOFT_DELETED_AT.epochMilliseconds);
    const holder = yield* sites.registration.registerProfile("holder@example.com", "someone");
    yield* requestErasure({
      accountId: holder.accountId,
      cancel: null,
      heldHandleDigest: createAuthService(config).heldHandleDigest,
    });
    yield* everyAppDone(holder.accountId);
    const { db } = yield* Db;
    const [job] = yield* Effect.promise(() =>
      db.select().from(deletionJobs).where(eq(deletionJobs.accountId, holder.accountId)),
    );
    expect(
      (yield* hardDeleteAccount(job!, HARD_DELETED_AT, {
        aiExpected: false,
        supportExpected: false,
      })).deleted,
    ).toBe(true);
    const holds = yield* Effect.promise(() => db.select().from(handleHolds));
    expect(holds).toEqual([
      expect.objectContaining({
        accountId: null,
        releaseAt: toEpochSeconds(HARD_DELETED_AT) + 30 * 86_400,
      }),
    ]);
    return holds[0]!.releaseAt!;
  });

describe.each(SITES)("the hold a hard delete wrote, at $site", ({ attempt, taken, free }) => {
  it.effect("refuses the handle the second before its release", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    const sites = makeSites();
    return Effect.gen(function* () {
      const releaseAt = yield* erasedHolder(sites);
      vi.setSystemTime((releaseAt - 1) * 1000);
      expect(yield* attempt(sites, "someone")).toBe(taken);
    }).pipe(Effect.provide(sites.layer));
  });

  it.effect("admits it from the second of its release", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    const sites = makeSites();
    return Effect.gen(function* () {
      const releaseAt = yield* erasedHolder(sites);
      vi.setSystemTime(releaseAt * 1000);
      expect(yield* attempt(sites, "someone")).toBe(free);
    }).pipe(Effect.provide(sites.layer));
  });
});

describe("createOrganisationService without the held-handle digest", () => {
  it.effect("refuses to create, as a defect", () => {
    const sites = makeSites();
    return Effect.gen(function* () {
      const { id } = yield* owner(sites);
      const exit = yield* Effect.exit(
        createOrganisationService().createOrganisation(id, "someone", "Someone"),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }).pipe(Effect.provide(sites.layer));
  });
});
