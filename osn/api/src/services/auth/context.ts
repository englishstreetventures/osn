import { createHmac } from "node:crypto";

import { makeHeldHandleDigest } from "../../lib/handle-hold";
import { createInMemoryRecoveryLockoutStore } from "../../lib/recovery-lockout-store";
import type { AuthConfig } from "./config";
import {
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
  EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW_MS,
  LINK_RESENDS_PER_MAILBOX_MAX,
  LINK_RESENDS_PER_MAILBOX_WINDOW_MS,
  PROFILE_SWITCH_MAX,
  PROFILE_SWITCH_WINDOW_MS,
  RECOVERY_RESENDS_PER_ACCOUNT_MAX,
  RECOVERY_RESENDS_PER_ACCOUNT_WINDOW_MS,
  RECOVERY_LINKS_PER_ACCOUNT_CEILING,
  RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW_MS,
  RECOVERY_LINKS_PER_ADDRESS_MAX,
  RECOVERY_LINKS_PER_ADDRESS_WINDOW_MS,
  REGISTRATION_LINK_LOCKOUT_MS,
  REGISTRATION_LINK_LOCKOUT_THRESHOLD,
  REGISTRATION_FIRST_LINKS_MAX,
  REGISTRATION_FIRST_LINKS_WINDOW_MS,
  REGISTRATION_SENDS_PER_ADDRESS_MAX,
  REGISTRATION_SENDS_PER_ADDRESS_WINDOW_MS,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW_MS,
  TOTP_LOCKOUT_MS,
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
  const accessTokenTtl = config.accessTokenTtl ?? 300;
  const refreshTokenTtl = config.refreshTokenTtl ?? 2592000;
  const otpTtl = config.otpTtl ?? 600;
  const stepUpTokenTtl = config.stepUpTokenTtl ?? 300;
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
    config.profileSwitchCap ??
    createInMemoryAccountCap(PROFILE_SWITCH_MAX, PROFILE_SWITCH_WINDOW_MS);
  const emailChangeBeginCap =
    config.emailChangeBeginCap ??
    createInMemoryAccountCap(
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
      EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW_MS,
    );
  const recoveryLinkAddressCap =
    config.recoveryLinkAddressCap ??
    createInMemoryAccountCap(RECOVERY_LINKS_PER_ADDRESS_MAX, RECOVERY_LINKS_PER_ADDRESS_WINDOW_MS);
  const recoveryResendCap =
    config.recoveryResendCap ??
    createInMemoryAccountCap(
      RECOVERY_RESENDS_PER_ACCOUNT_MAX,
      RECOVERY_RESENDS_PER_ACCOUNT_WINDOW_MS,
    );
  const recoveryLinkCeiling =
    config.recoveryLinkCeiling ??
    createInMemoryAccountCap(
      RECOVERY_LINKS_PER_ACCOUNT_CEILING,
      RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW_MS,
    );
  const registrationSendCap =
    config.registrationSendCap ??
    createInMemoryAccountCap(
      REGISTRATION_SENDS_PER_ADDRESS_MAX,
      REGISTRATION_SENDS_PER_ADDRESS_WINDOW_MS,
    );
  const recoveryLockoutStore = config.recoveryLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const recoveryOtpLockoutStore =
    config.recoveryOtpLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const registrationLinkLockoutStore =
    config.registrationLinkLockoutStore ??
    createInMemoryRecoveryLockoutStore({
      threshold: REGISTRATION_LINK_LOCKOUT_THRESHOLD,
      lockoutMs: REGISTRATION_LINK_LOCKOUT_MS,
    });
  const registrationFirstLinkCap =
    config.registrationFirstLinkCap ??
    createInMemoryAccountCap(REGISTRATION_FIRST_LINKS_MAX, REGISTRATION_FIRST_LINKS_WINDOW_MS);
  const stepUpLinkCeiling =
    config.stepUpLinkCeiling ??
    createInMemoryAccountCap(
      STEP_UP_LINKS_PER_ACCOUNT_CEILING,
      STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW_MS,
    );
  const linkResendCap =
    config.linkResendCap ??
    createInMemoryAccountCap(LINK_RESENDS_PER_MAILBOX_MAX, LINK_RESENDS_PER_MAILBOX_WINDOW_MS);
  const stepUpLinkLockoutStore =
    config.stepUpLinkLockoutStore ?? createInMemoryRecoveryLockoutStore();
  const totpLockoutStore =
    config.totpLockoutStore ??
    createInMemoryRecoveryLockoutStore({
      threshold: TOTP_LOCKOUT_THRESHOLD,
      lockoutMs: TOTP_LOCKOUT_MS,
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
    refreshTokenTtl,
    otpTtl,
    stepUpTokenTtl,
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
