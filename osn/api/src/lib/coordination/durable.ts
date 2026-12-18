import {
  createCoordinationClient,
  createCoordinationRateLimiter,
  type CoordinationClient,
  type CoordinationNamespace,
  type CoordinationOp,
  type CoordinationRateLimiter,
} from "@shared/coordination";
import type { RateLimiterBackend } from "@shared/rate-limit";
import type { Temporal } from "@shared/temporal";

import { metricCeremonyStoreOp, metricCoordinationStoreOp } from "../../metrics";
import type { AccountErasureRateLimiters } from "../../routes/account-erasure";
import {
  AUTH_RATE_LIMITS,
  OSN_RATE_LIMITS,
  type AuthRateLimiters,
  type RateLimitBudget,
} from "../../routes/auth/limiters";
import {
  REGISTRATION_LINK_LOCKOUT,
  REGISTRATION_LINK_LOCKOUT_THRESHOLD,
  TOTP_LOCKOUT,
  TOTP_LOCKOUT_THRESHOLD,
} from "../../services/auth/constants";
import type {
  AppStepUpRequest,
  CeremonyStores,
  ChallengeClaimStore,
  ChallengeClaimStoreName,
  ChallengeEntry,
  CrossDeviceRequest,
  PendingAuthorizeRequest,
  PendingEmailChange,
  PendingRegistration,
  PendingTotpEnrollment,
  RecoveryDisownToken,
  EmailLinkChallenge,
  RegistrationChallengeEntry,
  StepUpJtiStore,
} from "../../services/auth/stores";
import type { CeremonyStore, CeremonyStoreOp } from "../ceremony-store";
import { RECOVERY_LOCKOUT, RECOVERY_LOCKOUT_THRESHOLD } from "../recovery-lockout-store";
import type { RecoveryLockoutStore } from "../recovery-lockout-store";
import type { CoordinationErrorReporter, CoordinationStores } from "./index";
import type { CeremonyStoreName, CoordinationStoreName, LockoutStoreName } from "./names";
import { createCoordinationProbe } from "./probe";

function measured(ns: CoordinationNamespace, store: CoordinationStoreName): CoordinationNamespace {
  return {
    getByName(name, options) {
      const stub = ns.getByName(name, options);
      const count = <A>(op: CoordinationOp, run: () => Promise<A>): Promise<A> => {
        let pending: Promise<A>;
        try {
          pending = run();
        } catch (error) {
          metricCoordinationStoreOp({ store, op, result: "error" });
          throw error;
        }
        return pending.then(
          (value) => {
            metricCoordinationStoreOp({ store, op, result: "ok" });
            return value;
          },
          (error: unknown) => {
            metricCoordinationStoreOp({ store, op, result: "error" });
            throw error;
          },
        );
      };
      return {
        increment: (windowMs) => count("increment", () => stub.increment(windowMs)),
        count: () => count("count", () => stub.count()),
        read: () => count("read", () => stub.read()),
        write: (value, ttlMs) => count("write", () => stub.write(value, ttlMs)),
        remove: (expected) =>
          count("remove", () => (expected === undefined ? stub.remove() : stub.remove(expected))),
        claim: (ttlMs) => count("claim", () => stub.claim(ttlMs)),
        guess: () => count("guess", () => stub.guess()),
        take: () => count("take", () => stub.take()),
        swap: (expected, value, ttlMs) => count("swap", () => stub.swap(expected, value, ttlMs)),
      };
    },
  };
}

function limiter(
  ns: CoordinationNamespace,
  store: CoordinationStoreName,
  budget: RateLimitBudget,
  onError: CoordinationErrorReporter,
): CoordinationRateLimiter {
  return createCoordinationRateLimiter(measured(ns, store), {
    namespace: store,
    maxRequests: budget.maxRequests,
    windowMs: budget.window.total("milliseconds"),
    onError,
  });
}

function client(
  ns: CoordinationNamespace,
  store: CoordinationStoreName,
  onError: CoordinationErrorReporter,
): CoordinationClient {
  return createCoordinationClient(measured(ns, store), { namespace: store, onError });
}

/**
 * A ceremony store whose entries are JSON in one object per key. A value that
 * does not parse reads as absent: this store is its only writer, so that is a
 * truncated or foreign entry, and "absent" sends the user back to `begin`.
 */
export function createDurableCeremonyStore<V>(
  ns: CoordinationNamespace,
  name: CeremonyStoreName,
  onError: CoordinationErrorReporter,
): CeremonyStore<V> {
  const store = client(ns, name, onError);
  const op = (kind: CeremonyStoreOp) =>
    metricCeremonyStoreOp({ op: kind, namespace: name, backend: "durable_object" });
  const parse = (raw: string | null): V | null => {
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as V;
    } catch {
      return null;
    }
  };
  const holding = (expected: V | undefined) =>
    expected === undefined ? undefined : { value: JSON.stringify(expected) };
  return {
    backend: "durable_object",
    namespace: name,
    async set(key, value, ttl) {
      op("set");
      await store.write(key, JSON.stringify(value), ttl.total("milliseconds"));
    },
    async get(key) {
      op("get");
      return parse(await store.read(key));
    },
    async delete(key, expected) {
      op("delete");
      await store.remove(key, holding(expected));
    },
    async consume(key, expected) {
      op("delete");
      return store.remove(key, holding(expected));
    },
    async guess(key) {
      op("guess");
      const { value, n } = await store.guess(key);
      return { value: parse(value), n };
    },
    async take(key) {
      op("take");
      return parse(await store.take(key));
    },
    async swap(key, expected, value, ttl) {
      op("swap");
      return store.swap(
        key,
        expected === null ? null : JSON.stringify(expected),
        JSON.stringify(value),
        ttl.total("milliseconds"),
      );
    },
  };
}

/** A per-account failed-attempt counter. See the module docstring for its failure posture. */
export function createDurableLockoutStore(
  ns: CoordinationNamespace,
  name: LockoutStoreName,
  config: { readonly threshold: number; readonly lockout: Temporal.Duration },
  onError: CoordinationErrorReporter,
): RecoveryLockoutStore {
  const store = client(ns, name, onError);
  return {
    backend: "durable_object",
    async status(accountId) {
      try {
        const failures = await store.count(accountId);
        return { status: failures >= config.threshold ? "locked" : "open", failures };
      } catch {
        return { status: "unknown" };
      }
    },
    async recordFailure(accountId) {
      try {
        return await store.increment(accountId, config.lockout.total("milliseconds"));
      } catch {
        return "unknown";
      }
    },
    async reset(accountId, failures) {
      try {
        await store.remove(accountId, { hits: failures });
      } catch {}
    },
  };
}

/** The step-up token guard: the first `claim` of a token id wins. */
export function createDurableJtiStore(
  ns: CoordinationNamespace,
  onError: CoordinationErrorReporter,
): StepUpJtiStore {
  const store = client(ns, "step_up_jti", onError);
  return {
    consume: (jti, ttl) => store.claim(jti, ttl.total("milliseconds")),
  };
}

function createDurableChallengeClaimStore(
  ns: CoordinationNamespace,
  onError: CoordinationErrorReporter,
  name: ChallengeClaimStoreName,
): ChallengeClaimStore {
  const store = client(ns, name, onError);
  return {
    namespace: name,
    claim: (nonce, ttl) => store.claim(nonce, ttl.total("milliseconds")),
  };
}

/** Every store on the `COORDINATION` binding `ns`. */
export function createDurableCoordination(
  ns: CoordinationNamespace,
  onError: CoordinationErrorReporter,
): CoordinationStores {
  const named = (budget: RateLimitBudget & { readonly store: CoordinationStoreName }) =>
    limiter(ns, budget.store, budget, onError);

  const authRateLimiters = {} as { -readonly [K in keyof AuthRateLimiters]: RateLimiterBackend };
  for (const key of Object.keys(AUTH_RATE_LIMITS) as (keyof AuthRateLimiters)[]) {
    const budget = AUTH_RATE_LIMITS[key];
    authRateLimiters[key] = limiter(ns, `auth.${budget.ns}`, budget, onError);
  }

  const ceremony = <V>(name: CeremonyStoreName) => createDurableCeremonyStore<V>(ns, name, onError);
  const ceremonyStores: CeremonyStores = {
    registrationChallenges: ceremony<RegistrationChallengeEntry>("reg_challenge"),
    loginChallenges: ceremony<ChallengeEntry>("login_challenge"),
    pendingRegistrations: ceremony<PendingRegistration>("pending_registration"),
    stepUpPasskeyChallenges: ceremony<ChallengeEntry>("step_up_challenge"),
    pendingTotpEnrollments: ceremony<PendingTotpEnrollment>("pending_totp_enroll"),
    pendingEmailChanges: ceremony<PendingEmailChange>("pending_email_change"),
    crossDeviceRequests: ceremony<CrossDeviceRequest>("cross_device"),
    authorizeRequests: ceremony<PendingAuthorizeRequest>("oidc_authorize_request"),
    recoveryDisownTokens: ceremony<RecoveryDisownToken>("recovery_disown"),
    emailLinks: ceremony<EmailLinkChallenge>("email_link"),
    appStepUpRequests: ceremony<AppStepUpRequest>("app_step_up"),
  };

  const accountErasureRateLimiters: AccountErasureRateLimiters = {
    accountDelete: named(OSN_RATE_LIMITS.accountDelete),
    accountRestore: named(OSN_RATE_LIMITS.accountRestore),
    accountDeletionStatus: named(OSN_RATE_LIMITS.accountDeletionStatus),
    accountDataLink: named(OSN_RATE_LIMITS.accountDataLink),
  };

  const recoveryLockout = { threshold: RECOVERY_LOCKOUT_THRESHOLD, lockout: RECOVERY_LOCKOUT };

  return {
    backend: "durable_object",
    authRateLimiters,
    graphRateLimiter: named(OSN_RATE_LIMITS.graphWrite),
    orgRateLimiters: {
      write: named(OSN_RATE_LIMITS.orgWrite),
      invite: named(OSN_RATE_LIMITS.orgInvite),
      inviteEmail: named(OSN_RATE_LIMITS.orgInviteEmail),
    },
    profileRateLimiters: {
      profileCreate: named(OSN_RATE_LIMITS.profileCreate),
      profileDelete: named(OSN_RATE_LIMITS.profileDelete),
      profileSetDefault: named(OSN_RATE_LIMITS.profileSetDefault),
      profileUpdate: named(OSN_RATE_LIMITS.profileUpdate),
    },
    recommendationRateLimiters: {
      suggest: named(OSN_RATE_LIMITS.recommendationSuggest),
      search: named(OSN_RATE_LIMITS.recommendationSearch),
    },
    accountExportLimiter: named(OSN_RATE_LIMITS.accountExport),
    accountExportIpLimiter: named(OSN_RATE_LIMITS.accountExportIp),
    arcJwksRateLimiters: {
      minute: named(OSN_RATE_LIMITS.arcJwksIp),
      hour: named(OSN_RATE_LIMITS.arcJwksIpHour),
    },
    accountErasureRateLimiters,
    stepUpJtiStore: createDurableJtiStore(ns, onError),
    passkeyChallengeClaims: createDurableChallengeClaimStore(
      ns,
      onError,
      "passkey_challenge_claim",
    ),
    emailVerificationNonceClaims: createDurableChallengeClaimStore(
      ns,
      onError,
      "email_verification_nonce",
    ),
    ceremonyStores,
    recoveryLockoutStore: createDurableLockoutStore(
      ns,
      "recovery_lockout",
      recoveryLockout,
      onError,
    ),
    recoveryOtpLockoutStore: createDurableLockoutStore(
      ns,
      "recovery_otp_lockout",
      recoveryLockout,
      onError,
    ),
    totpLockoutStore: createDurableLockoutStore(
      ns,
      "totp_lockout",
      { threshold: TOTP_LOCKOUT_THRESHOLD, lockout: TOTP_LOCKOUT },
      onError,
    ),
    registrationLinkLockoutStore: createDurableLockoutStore(
      ns,
      "registration_link_lockout",
      { threshold: REGISTRATION_LINK_LOCKOUT_THRESHOLD, lockout: REGISTRATION_LINK_LOCKOUT },
      onError,
    ),
    stepUpLinkLockoutStore: createDurableLockoutStore(
      ns,
      "step_up_link_lockout",
      recoveryLockout,
      onError,
    ),
    profileSwitchCap: named(OSN_RATE_LIMITS.profileSwitchCap),
    emailChangeBeginCap: named(OSN_RATE_LIMITS.emailChangeBeginCap),
    recoveryLinkAddressCap: named(OSN_RATE_LIMITS.recoveryLinkAddressCap),
    recoveryResendCap: named(OSN_RATE_LIMITS.recoveryResendCap),
    recoveryLinkCeiling: named(OSN_RATE_LIMITS.recoveryLinkCeiling),
    registrationSendCap: named(OSN_RATE_LIMITS.registrationSendCap),
    registrationFirstLinkCap: named(OSN_RATE_LIMITS.registrationFirstLinkCap),
    stepUpLinkCeiling: named(OSN_RATE_LIMITS.stepUpLinkCeiling),
    linkResendCap: named(OSN_RATE_LIMITS.linkResendCap),
    healthProbe: createCoordinationProbe(client(ns, "health_probe", onError)),
    healthProbeLimiter: named(OSN_RATE_LIMITS.healthCoordination),
  };
}
