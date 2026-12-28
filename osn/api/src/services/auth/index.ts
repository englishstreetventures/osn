import { createAppStepUpModule } from "./app-step-up";
import type { AuthConfig } from "./config";
import { createAuthContext } from "./context";
import { createCrossDeviceModule } from "./cross-device";
import { createEmailChangeModule } from "./email-change";
import { createEmailLinkModule } from "./email-link";
import { createEmailVerificationModule } from "./email-verification-token";
import { hashSessionToken } from "./helpers";
import { createOidcModule } from "./oidc";
import { createPasskeyManagementModule } from "./passkey-management";
import { createPasskeysModule } from "./passkeys";
import { createProfileSwitchModule } from "./profile-switch";
import { createProfilesModule } from "./profiles";
import { createRecoveryModule } from "./recovery";
import { createRecoveryFactorsModule } from "./recovery-factors";
import { createRegistrationModule } from "./registration";
import { createSecurityEventsModule } from "./security-events";
import { createSessionsModule } from "./sessions";
import { createStepUpModule } from "./step-up";
import { createTokensModule } from "./tokens";
import { createTotpModule } from "./totp";

export type { OidcErrorCode } from "./errors";
export type { AuthConfig } from "./config";
export type { AuthorizeSession } from "./oidc";
export { authorizeNeeds, validateClientRegistration } from "./oidc";
export type { PublicProfile } from "./types";

export function createAuthService(config: AuthConfig) {
  const ctx = createAuthContext(config);

  const profiles = createProfilesModule();
  const tokens = createTokensModule(ctx, profiles);
  const sessions = createSessionsModule();
  const emailLinks = createEmailLinkModule(ctx);
  const stepUp = createStepUpModule(ctx, emailLinks);
  const appStepUp = createAppStepUpModule(ctx, stepUp);
  const securityEvents = createSecurityEventsModule(ctx, stepUp);
  const emailVerification = createEmailVerificationModule(ctx);
  const registration = createRegistrationModule(
    ctx,
    profiles,
    tokens,
    emailLinks,
    emailVerification,
  );
  const profileSwitch = createProfileSwitchModule(ctx, profiles, tokens);
  const passkeys = createPasskeysModule(ctx, profiles, tokens, sessions, stepUp, securityEvents);
  const passkeyManagement = createPasskeyManagementModule(ctx, sessions, securityEvents);
  const recovery = createRecoveryModule(ctx, profiles, tokens);
  const emailChange = createEmailChangeModule(ctx, stepUp, emailLinks, securityEvents);
  const crossDevice = createCrossDeviceModule(ctx, profiles, tokens, securityEvents);
  const oidc = createOidcModule(ctx, profiles);
  const totp = createTotpModule(ctx, securityEvents, stepUp);
  const recoveryFactors = createRecoveryFactorsModule(
    ctx,
    profiles,
    tokens,
    totp,
    securityEvents,
    emailLinks,
  );

  return {
    findProfileByEmail: profiles.findProfileByEmail,
    findProfileByHandle: profiles.findProfileByHandle,
    findProfileById: profiles.findProfileById,
    findProfileByIdIncludingTombstoned: profiles.findProfileByIdIncludingTombstoned,
    findAccountById: profiles.findAccountById,
    findDefaultProfile: profiles.findDefaultProfile,
    resolveIdentifier: profiles.resolveIdentifier,
    registerProfile: registration.registerProfile,
    beginRegistration: registration.beginRegistration,
    resendRegistration: registration.resendRegistration,
    registrationStatus: registration.registrationStatus,
    emailVerificationNonce: emailVerification.mintNonce,
    emailLinkCandidates: emailLinks.candidates,
    confirmEmailLink: emailLinks.confirm,
    checkHandle: registration.checkHandle,
    issueTokens: tokens.issueTokens,
    issueRecoverySession: tokens.issueRecoverySession,
    refreshTokens: tokens.refreshTokens,
    verifyRefreshToken: tokens.verifyRefreshToken,
    verifyAccessToken: tokens.verifyAccessToken,
    verifyRecoveryAccessToken: tokens.verifyRecoveryAccessToken,
    verifyPendingDeletionAccessToken: tokens.verifyPendingDeletionAccessToken,
    switchProfile: profileSwitch.switchProfile,
    listAccountProfiles: profileSwitch.listAccountProfiles,
    beginPasskeyRegistration: passkeys.beginPasskeyRegistration,
    completePasskeyRegistration: passkeys.completePasskeyRegistration,
    beginPasskeyLogin: passkeys.beginPasskeyLogin,
    completePasskeyLoginDirect: passkeys.completePasskeyLoginDirect,
    listPasskeys: passkeyManagement.listPasskeys,
    renamePasskey: passkeyManagement.renamePasskey,
    deletePasskey: passkeyManagement.deletePasskey,
    invalidateSession: sessions.invalidateSession,
    endReplacedSession: sessions.endReplacedSession,
    resolveSessionByBinding: sessions.resolveSessionByBinding,
    classifyCallerSession: sessions.classifyCallerSession,
    resolveLiveOrdinarySession: sessions.resolveLiveOrdinarySession,
    endRestrictedSession: sessions.endRestrictedSession,
    invalidateOtherAccountSessions: sessions.invalidateOtherAccountSessions,
    generateRecoveryCodesForAccount: recovery.generateRecoveryCodesForAccount,
    consumeRecoveryCode: recovery.consumeRecoveryCode,
    completeRecoveryLogin: recovery.completeRecoveryLogin,
    countActiveRecoveryCodes: recovery.countActiveRecoveryCodes,
    beginEmailRecovery: recoveryFactors.beginEmailRecovery,
    emailRecoveryStatus: recoveryFactors.emailRecoveryStatus,
    resendEmailRecovery: recoveryFactors.resendEmailRecovery,
    completeTotpRecovery: recoveryFactors.completeTotpRecovery,
    disownRecovery: recoveryFactors.disownRecovery,
    listUnacknowledgedSecurityEvents: securityEvents.listUnacknowledgedSecurityEvents,
    acknowledgeSecurityEvent: securityEvents.acknowledgeSecurityEvent,
    acknowledgeAllSecurityEvents: securityEvents.acknowledgeAllSecurityEvents,
    notifyRecovery: recovery.notifyRecovery,
    notifyRecoveryByAccountId: recovery.notifyRecoveryByAccountId,
    notifySecurityEventByAccountId: securityEvents.notifySecurityEventByAccountId,
    notifySecurityEventTo: securityEvents.notifySecurityEventTo,
    beginStepUpPasskey: stepUp.beginStepUpPasskey,
    completeStepUpPasskey: stepUp.completeStepUpPasskey,
    beginStepUpEmail: stepUp.beginStepUpEmail,
    stepUpEmailStatus: stepUp.stepUpEmailStatus,
    resendStepUpEmail: stepUp.resendStepUpEmail,
    verifyStepUpForRecoveryGenerate: stepUp.verifyStepUpForRecoveryGenerate,
    verifyStepUpForPasskeyDelete: stepUp.verifyStepUpForPasskeyDelete,
    verifyStepUpForEmailChange: stepUp.verifyStepUpForEmailChange,
    verifyStepUpForCrossDeviceApprove: stepUp.verifyStepUpForCrossDeviceApprove,
    verifyStepUpForPasskeyRegister: stepUp.verifyStepUpForPasskeyRegister,
    verifyStepUpForTotpEnroll: stepUp.verifyStepUpForTotpEnroll,
    verifyStepUpForTotpDisable: stepUp.verifyStepUpForTotpDisable,
    beginTotpEnrollment: totp.beginTotpEnrollment,
    completeTotpEnrollment: totp.completeTotpEnrollment,
    disableTotp: totp.disableTotp,
    getTotpStatus: totp.getTotpStatus,
    completeStepUpTotp: totp.completeStepUpTotp,
    verifyStepUpForAccountDelete: stepUp.verifyStepUpForAccountDelete,
    verifyStepUpForAccountExport: stepUp.verifyStepUpForAccountExport,
    verifyStepUpForAccountRestore: stepUp.verifyStepUpForAccountRestore,
    verifyStepUpForExternalPurpose: stepUp.verifyStepUpForExternalPurpose,
    issueStepUpToken: stepUp.issueStepUpToken,
    beginAppStepUp: appStepUp.beginAppStepUp,
    readAppStepUp: appStepUp.readAppStepUp,
    confirmAppStepUp: appStepUp.confirmAppStepUp,
    verifyAppStepUp: appStepUp.verifyAppStepUp,
    listAccountSessions: sessions.listAccountSessions,
    revokeAccountSession: sessions.revokeAccountSession,
    revokeAllOtherAccountSessions: sessions.revokeAllOtherAccountSessions,
    beginEmailChange: emailChange.beginEmailChange,
    emailChangeStatus: emailChange.emailChangeStatus,
    resendEmailChange: emailChange.resendEmailChange,
    completeEmailChange: emailChange.completeEmailChange,
    beginCrossDeviceLogin: crossDevice.beginCrossDeviceLogin,
    getCrossDeviceLoginStatus: crossDevice.getCrossDeviceLoginStatus,
    approveCrossDeviceLogin: crossDevice.approveCrossDeviceLogin,
    rejectCrossDeviceLogin: crossDevice.rejectCrossDeviceLogin,
    findOidcClient: oidc.findClient,
    validateAuthorizeRequest: oidc.validateAuthorizeRequest,
    prepareAuthorization: oidc.prepareAuthorization,
    loadAuthorizeRequest: oidc.loadAuthorizeRequest,
    completeAuthorization: oidc.completeAuthorization,
    declineAuthorization: oidc.declineAuthorization,
    buildOidcCodeRedirect: oidc.buildCodeRedirect,
    buildOidcErrorRedirect: oidc.buildErrorRedirect,
    exchangeAuthorizationCode: oidc.exchangeAuthorizationCode,
    findAuthorizingAccount: oidc.findAuthorizingAccount,
    isMainProfileOnly: oidc.isMainProfileOnly,
    disableApp: oidc.disableApp,
    listProfileApps: oidc.listProfileApps,
    registerOidcClient: oidc.registerClient,
    listOwnedOidcClients: oidc.listOwnedClients,
    disableOwnedOidcClient: oidc.disableOwnedClient,
    hashSessionToken: (token: string) => hashSessionToken(token),
    heldHandleDigest: ctx.heldHandleDigest,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
