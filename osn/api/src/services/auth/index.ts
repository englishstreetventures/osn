/**
 * Auth service — composition root.
 *
 * The service is a factory (`createAuthService`) that wires the domain
 * modules together over a shared {@link AuthContext} (resolved config +
 * injected stores) and returns the flat method surface the routes and
 * tests consume. Module layering (acyclic):
 *
 *   context → profiles → tokens ─┬→ registration (over email-link) / profile-switch / recovery
 *   sessions ─────────────────────┤
 *   step-up → security-events ────┴→ passkeys / passkey-management /
 *                                     email-change / cross-device / totp
 *
 * `recovery-factors` sits last: it needs `totp` (for `checkTotpCode`) as well as
 * profiles, tokens and security-events, and `totp` is itself the last of the
 * others to be built.
 *
 * The exports below are the names routes and tests import from
 * `services/auth`; everything else is imported from its module directly.
 */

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
export { validateClientRegistration } from "./oidc";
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
  // Built last — it consumes `totp`, which is itself built after everything
  // else it needs. Moving this above line 96 leaves `checkTotpCode` undefined.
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
    // A nonce for the sign-up form's Email Verification API field; null while
    // the flag is off.
    emailVerificationNonce: emailVerification.mintNonce,
    // Shared by every flow that emails a link. The read offers the confirm
    // page its candidates; the confirm marks the request confirmed and nothing
    // else. Neither mints a session.
    emailLinkCandidates: emailLinks.candidates,
    confirmEmailLink: emailLinks.confirm,
    checkHandle: registration.checkHandle,
    issueTokens: tokens.issueTokens,
    // The restricted-session primitive, minted by the email-recovery claim
    // and the TOTP recovery completer below, and by nothing else.
    issueRecoverySession: tokens.issueRecoverySession,
    refreshTokens: tokens.refreshTokens,
    verifyRefreshToken: tokens.verifyRefreshToken,
    verifyAccessToken: tokens.verifyAccessToken,
    verifyRecoveryAccessToken: tokens.verifyRecoveryAccessToken,
    // The pending-deletion audience; `resolveAccountWindowPrincipal` is its
    // one caller.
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
    // `POST /login/recovery/end`: a restricted session ended by its own token.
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
    // Exposed so tests can pin the "account email missing" / "no mailer
    // configured" defensive branches; in production this is only invoked
    // internally by the generate/consume paths.
    notifyRecovery: recovery.notifyRecovery,
    notifyRecoveryByAccountId: recovery.notifyRecoveryByAccountId,
    // Exposed for the same reason: tests pin the shared helper's
    // missing-recipient branch and per-call-site template/kind wiring; in
    // production it is only invoked internally by the passkey add/remove
    // and cross-device-login flows.
    notifySecurityEventByAccountId: securityEvents.notifySecurityEventByAccountId,
    // For a route that already holds the account's address: the account
    // deletion's scheduled and cancelled notices.
    notifySecurityEventTo: securityEvents.notifySecurityEventTo,
    beginStepUpPasskey: stepUp.beginStepUpPasskey,
    completeStepUpPasskey: stepUp.completeStepUpPasskey,
    // Step-up by a link to the account's own address. The link's page only
    // confirms; the token goes to the status poll of the tab that began.
    beginStepUpEmail: stepUp.beginStepUpEmail,
    stepUpEmailStatus: stepUp.stepUpEmailStatus,
    resendStepUpEmail: stepUp.resendStepUpEmail,
    verifyStepUpForRecoveryGenerate: stepUp.verifyStepUpForRecoveryGenerate,
    verifyStepUpForPasskeyDelete: stepUp.verifyStepUpForPasskeyDelete,
    verifyStepUpForEmailChange: stepUp.verifyStepUpForEmailChange,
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
    // An app's step-up request: begun and verified by the app over ARC,
    // confirmed by the person on Musubi.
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
    revokeOidcConsent: oidc.revokeConsent,
    listOidcConsents: oidc.listConsents,
    registerOidcClient: oidc.registerClient,
    listOwnedOidcClients: oidc.listOwnedClients,
    disableOwnedOidcClient: oidc.disableOwnedClient,
    hashSessionToken: (token: string) => hashSessionToken(token),
    // The `handle_holds` digest, for the services outside auth that write or
    // read holds: profile and organisation creation, and the soft delete.
    heldHandleDigest: ctx.heldHandleDigest,
  };
}

// Type alias for the service
export type AuthService = ReturnType<typeof createAuthService>;
