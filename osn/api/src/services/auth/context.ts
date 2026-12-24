import { createHmac } from "node:crypto";

import { duration } from "../../lib/clock";
import { makeHeldHandleDigest } from "../../lib/handle-hold";
import { createInMemoryRecoveryLockoutStore } from "../../lib/recovery-lockout-store";
import type { AuthConfig } from "./config";
import {
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW,
  LINK_RESENDS_PER_MAILBOX_MAX,
  LINK_RESENDS_PER_MAILBOX_WINDOW,
  PROFILE_SWITCH_MAX,
  PROFILE_SWITCH_WINDOW,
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
} from "./constants";
import { createServerMac } from "./server-mac";
import {
  createDefaultCeremonyStores,
  createInMemoryChallengeClaimStore,
  createInMemoryAccountCap,
  createInMemoryJtiStore,
} from "./stores";

export function createAuthContext(config: AuthConfig) {
  const accessTokenTtl = duration({ seconds: config.accessTokenTtl ?? 300 });
  const refreshTokenTtl = duration({ seconds: config.refreshTokenTtl ?? 2592000 });
  const otpTtl = duration({ seconds: config.otpTtl ?? 600 });
  const stepUpTokenTtl = duration({ seconds: config.stepUpTokenTtl ?? 300 });
  const accessTokenTtlSec = accessTokenTtl.total("seconds");
  const stepUpTokenTtlSec = stepUpTokenTtl.total("seconds");
  const recoveryGenerateAllowedAmr = new Set<string>(
    config.recoveryGenerateAllowedAmr ?? ["webauthn", "otp", "totp"],
  );
  const passkeyDeleteAllowedAmr = new Set<string>(config.passkeyDeleteAllowedAmr ?? ["webauthn"]);
  const passkeyRegisterAllowedAmr = new Set<string>(
    config.passkeyRegisterAllowedAmr ?? ["webauthn", "otp", "totp"],
  );
  const emailChangeAllowedAmr = new Set<string>(["webauthn", "otp"]);
  const appDeleteAllowedAmr = new Set<string>(["webauthn"]);
  const crossDeviceApproveAllowedAmr = new Set<string>(["webauthn"]);
  const jtiStore = config.stepUpJtiStore ?? createInMemoryJtiStore();
  const challengeClaims = config.passkeyChallengeClaims ?? createInMemoryChallengeClaimStore();
  const nonceClaims =
    config.emailVerificationNonceClaims ??
    createInMemoryChallengeClaimStore("email_verification_nonce");

  const stores = config.ceremonyStores ?? createDefaultCeremonyStores();
  const profileSwitchCap =
    config.profileSwitchCap ?? createInMemoryAccountCap(PROFILE_SWITCH_MAX, PROFILE_SWITCH_WINDOW);
  const emailChangeBeginCap =
    config.emailChangeBeginCap ??
    createInMemoryAccountCap(
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW,
    );
  const recoveryLinkAddressCap =
    config.recoveryLinkAddressCap ??
    createInMemoryAccountCap(RECOVERY_LINKS_PER_ADDRESS_MAX, RECOVERY_LINKS_PER_ADDRESS_WINDOW);
  const recoveryResendCap =
    config.recoveryResendCap ??
    createInMemoryAccountCap(RECOVERY_RESENDS_PER_ACCOUNT_MAX, RECOVERY_RESENDS_PER_ACCOUNT_WINDOW);
  const recoveryLinkCeiling =
    config.recoveryLinkCeiling ??
    createInMemoryAccountCap(
      RECOVERY_LINKS_PER_ACCOUNT_CEILING,
      RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW,
    );
  const registrationSendCap =
    config.registrationSendCap ??
    createInMemoryAccountCap(
      REGISTRATION_SENDS_PER_ADDRESS_MAX,
      REGISTRATION_SENDS_PER_ADDRESS_WINDOW,
    );
  const recoveryLockoutStore = config.recoveryLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const recoveryOtpLockoutStore =
    config.recoveryOtpLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const registrationLinkLockoutStore =
    config.registrationLinkLockoutStore ??
    createInMemoryRecoveryLockoutStore({
      threshold: REGISTRATION_LINK_LOCKOUT_THRESHOLD,
      lockout: REGISTRATION_LINK_LOCKOUT,
    });
  const registrationFirstLinkCap =
    config.registrationFirstLinkCap ??
    createInMemoryAccountCap(REGISTRATION_FIRST_LINKS_MAX, REGISTRATION_FIRST_LINKS_WINDOW);
  const stepUpLinkCeiling =
    config.stepUpLinkCeiling ??
    createInMemoryAccountCap(
      STEP_UP_LINKS_PER_ACCOUNT_CEILING,
      STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW,
    );
  const linkResendCap =
    config.linkResendCap ??
    createInMemoryAccountCap(LINK_RESENDS_PER_MAILBOX_MAX, LINK_RESENDS_PER_MAILBOX_WINDOW);
  const stepUpLinkLockoutStore =
    config.stepUpLinkLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const totpLockoutStore =
    config.totpLockoutStore ??
    createInMemoryRecoveryLockoutStore({
      threshold: TOTP_LOCKOUT_THRESHOLD,
      lockout: TOTP_LOCKOUT,
    });
  const hashIp = (ip: string): string | null => {
    const pepper = config.sessionIpPepper;
    if (!pepper) return null;
    return createHmac("sha256", pepper).update(ip).digest("hex");
  };
  const serverMac = createServerMac(config.sessionIpPepper);
  const heldHandleDigest = makeHeldHandleDigest(config.sessionIpPepper);

  return {
    config,
    accessTokenTtl,
    accessTokenTtlSec,
    refreshTokenTtl,
    otpTtl,
    stepUpTokenTtl,
    stepUpTokenTtlSec,
    recoveryGenerateAllowedAmr,
    passkeyDeleteAllowedAmr,
    passkeyRegisterAllowedAmr,
    emailChangeAllowedAmr,
    appDeleteAllowedAmr,
    crossDeviceApproveAllowedAmr,
    jtiStore,
    challengeClaims,
    nonceClaims,
    stores,
    profileSwitchCap,
    emailChangeBeginCap,
    recoveryLinkAddressCap,
    recoveryResendCap,
    recoveryLinkCeiling,
    registrationSendCap,
    stepUpLinkCeiling,
    linkResendCap,
    recoveryLockoutStore,
    recoveryOtpLockoutStore,
    registrationLinkLockoutStore,
    registrationFirstLinkCap,
    stepUpLinkLockoutStore,
    totpLockoutStore,
    hashIp,
    serverMac,
    heldHandleDigest,
  };
}

export type AuthContext = ReturnType<typeof createAuthContext>;
