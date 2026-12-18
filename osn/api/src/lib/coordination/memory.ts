import { createDefaultAccountErasureRateLimiters } from "../../routes/account-erasure";
import {
  createDefaultAuthRateLimiters,
  memoryLimiter,
  OSN_RATE_LIMITS,
} from "../../routes/auth/limiters";
import { createDefaultGraphRateLimiter } from "../../routes/graph";
import { createDefaultOrgRateLimiters } from "../../routes/organisation";
import { createDefaultProfileRateLimiters } from "../../routes/profile";
import { createDefaultRecommendationRateLimiters } from "../../routes/recommendations";
import {
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW,
  PROFILE_SWITCH_MAX,
  PROFILE_SWITCH_WINDOW,
  LINK_RESENDS_PER_MAILBOX_MAX,
  LINK_RESENDS_PER_MAILBOX_WINDOW,
  RECOVERY_RESENDS_PER_ACCOUNT_MAX,
  RECOVERY_RESENDS_PER_ACCOUNT_WINDOW,
  RECOVERY_LINKS_PER_ACCOUNT_CEILING,
  RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW,
  RECOVERY_LINKS_PER_ADDRESS_MAX,
  RECOVERY_LINKS_PER_ADDRESS_WINDOW,
  REGISTRATION_LINK_LOCKOUT,
  REGISTRATION_LINK_LOCKOUT_THRESHOLD,
  REGISTRATION_FIRST_LINKS_MAX,
  REGISTRATION_FIRST_LINKS_WINDOW,
  REGISTRATION_SENDS_PER_ADDRESS_MAX,
  REGISTRATION_SENDS_PER_ADDRESS_WINDOW,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW,
  TOTP_LOCKOUT,
  TOTP_LOCKOUT_THRESHOLD,
} from "../../services/auth/constants";
import {
  createDefaultCeremonyStores,
  createInMemoryChallengeClaimStore,
  createInMemoryAccountCap,
  createInMemoryJtiStore,
} from "../../services/auth/stores";
import { createInMemoryRecoveryLockoutStore } from "../recovery-lockout-store";
import type { CoordinationStores } from "./index";
import { createCoordinationProbe, createMemoryProbeTarget } from "./probe";

/** A fresh in-memory bundle. It cannot fail, so it reports nothing. */
export function createInMemoryCoordination(): CoordinationStores {
  return {
    backend: "memory",
    authRateLimiters: createDefaultAuthRateLimiters(),
    graphRateLimiter: createDefaultGraphRateLimiter(),
    orgRateLimiters: createDefaultOrgRateLimiters(),
    profileRateLimiters: createDefaultProfileRateLimiters(),
    recommendationRateLimiters: createDefaultRecommendationRateLimiters(),
    accountExportLimiter: memoryLimiter(OSN_RATE_LIMITS.accountExport),
    accountExportIpLimiter: memoryLimiter(OSN_RATE_LIMITS.accountExportIp),
    arcJwksRateLimiters: {
      minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
      hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
    },
    accountErasureRateLimiters: createDefaultAccountErasureRateLimiters(),
    stepUpJtiStore: createInMemoryJtiStore(),
    passkeyChallengeClaims: createInMemoryChallengeClaimStore(),
    emailVerificationNonceClaims: createInMemoryChallengeClaimStore("email_verification_nonce"),
    ceremonyStores: createDefaultCeremonyStores(),
    recoveryLockoutStore: createInMemoryRecoveryLockoutStore(),
    recoveryOtpLockoutStore: createInMemoryRecoveryLockoutStore(),
    totpLockoutStore: createInMemoryRecoveryLockoutStore({
      threshold: TOTP_LOCKOUT_THRESHOLD,
      lockout: TOTP_LOCKOUT,
    }),
    registrationLinkLockoutStore: createInMemoryRecoveryLockoutStore({
      threshold: REGISTRATION_LINK_LOCKOUT_THRESHOLD,
      lockout: REGISTRATION_LINK_LOCKOUT,
    }),
    stepUpLinkLockoutStore: createInMemoryRecoveryLockoutStore(),
    profileSwitchCap: createInMemoryAccountCap(PROFILE_SWITCH_MAX, PROFILE_SWITCH_WINDOW),
    emailChangeBeginCap: createInMemoryAccountCap(
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW,
    ),
    recoveryLinkAddressCap: createInMemoryAccountCap(
      RECOVERY_LINKS_PER_ADDRESS_MAX,
      RECOVERY_LINKS_PER_ADDRESS_WINDOW,
    ),
    recoveryResendCap: createInMemoryAccountCap(
      RECOVERY_RESENDS_PER_ACCOUNT_MAX,
      RECOVERY_RESENDS_PER_ACCOUNT_WINDOW,
    ),
    recoveryLinkCeiling: createInMemoryAccountCap(
      RECOVERY_LINKS_PER_ACCOUNT_CEILING,
      RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW,
    ),
    registrationSendCap: createInMemoryAccountCap(
      REGISTRATION_SENDS_PER_ADDRESS_MAX,
      REGISTRATION_SENDS_PER_ADDRESS_WINDOW,
    ),
    registrationFirstLinkCap: createInMemoryAccountCap(
      REGISTRATION_FIRST_LINKS_MAX,
      REGISTRATION_FIRST_LINKS_WINDOW,
    ),
    stepUpLinkCeiling: createInMemoryAccountCap(
      STEP_UP_LINKS_PER_ACCOUNT_CEILING,
      STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW,
    ),
    linkResendCap: createInMemoryAccountCap(
      LINK_RESENDS_PER_MAILBOX_MAX,
      LINK_RESENDS_PER_MAILBOX_WINDOW,
    ),
    healthProbe: createCoordinationProbe(createMemoryProbeTarget()),
    healthProbeLimiter: memoryLimiter(OSN_RATE_LIMITS.healthCoordination),
  };
}
