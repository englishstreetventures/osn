import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import type { Temporal } from "@shared/temporal";

import { duration } from "../../lib/clock";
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
  REGISTRATION_FIRST_LINKS_MAX,
  REGISTRATION_FIRST_LINKS_WINDOW,
  REGISTRATION_SENDS_PER_ADDRESS_MAX,
  REGISTRATION_SENDS_PER_ADDRESS_WINDOW,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING,
  STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW,
} from "../../services/auth/constants";

/**
 * Typed map of every rate limiter the auth routes consume. Each slot is a
 * `RateLimiterBackend`, so a caller can mix backends per endpoint — native
 * bindings for some, the coordination store for others — without touching
 * `createAuthRoutes` call sites.
 */
export type AuthRateLimiters = Readonly<{
  registerBegin: RateLimiterBackend;
  /**
   * Sign-up status poll (unauthenticated, per-IP). The tab that began polls
   * every few seconds while it waits, so the budget is a polling one.
   */
  registerStatus: RateLimiterBackend;
  /** Sign-up link Resend (unauthenticated, SENDS MAIL, per-IP). */
  registerResend: RateLimiterBackend;
  /** Email Verification API nonce mint (unauthenticated, per-IP). */
  emailVerificationNonce: RateLimiterBackend;
  /**
   * Emailed-link confirm (unauthenticated, per-IP). The 256-bit secret and the
   * per-request wipe are the real gate; this is the brake on flooding.
   */
  emailLinkConfirm: RateLimiterBackend;
  /**
   * Emailed-link candidates read (unauthenticated, per-IP): the confirm page
   * reads it once on load, again on a reload.
   */
  emailLinkCandidates: RateLimiterBackend;
  handleCheck: RateLimiterBackend;
  /** Cookie-backed refresh token grant (per-IP). */
  tokenRefresh: RateLimiterBackend;
  /** Session logout (per-IP). */
  logout: RateLimiterBackend;
  passkeyLoginBegin: RateLimiterBackend;
  passkeyLoginComplete: RateLimiterBackend;
  passkeyRegisterBegin: RateLimiterBackend;
  passkeyRegisterComplete: RateLimiterBackend;
  profileSwitch: RateLimiterBackend;
  profileList: RateLimiterBackend;
  /** Recovery code generation (authenticated) — per-account quota. */
  recoveryGenerate: RateLimiterBackend;
  /** Recovery code status (authenticated, settings read — mirrors sessionList). */
  recoveryStatus: RateLimiterBackend;
  /** Recovery code login — per-IP quota, stricter than normal login completers. */
  recoveryComplete: RateLimiterBackend;
  /**
   * Email account-recovery begin (unauthenticated, SENDS MAIL to the address on
   * file). Hour window, so no native binding can carry it. With Turnstile, the
   * per-(account, address) link cap (`recoveryLinkAddressCap`) and the daily
   * ceiling (`recoveryLinkCeiling`), it is what bounds first links; the
   * account's Resend cap never counts one.
   */
  recoveryEmailBegin: RateLimiterBackend;
  /**
   * Email account-recovery status, polled by the tab that began with its claim
   * secret; the poll that finds the link confirmed gets the restricted session.
   */
  recoveryEmailStatus: RateLimiterBackend;
  /** Email account-recovery Resend (another link for the same request; sends mail). */
  recoveryEmailResend: RateLimiterBackend;
  /** TOTP account-recovery complete (unauthenticated, verifies a 6-digit code). */
  recoveryTotpComplete: RateLimiterBackend;
  /**
   * Recovery disown (unauthenticated, presents a token from the notice email).
   * The 256-bit secret is the real gate; this is the coarse brake that stops
   * the endpoint being floodable.
   */
  recoveryDisown: RateLimiterBackend;
  /**
   * Ends a restricted session by its own access token (bearer-keyed, no mail,
   * no code check). A tab sends it once as it leaves recovery. Keyed on the
   * verified token's session binding, and on the address for any call whose
   * token does not verify.
   */
  recoveryEnd: RateLimiterBackend;
  /** Step-up passkey begin (authenticated, issues a challenge). */
  stepUpPasskeyBegin: RateLimiterBackend;
  /** Step-up passkey complete (authenticated, consumes assertion). */
  stepUpPasskeyComplete: RateLimiterBackend;
  /** Step-up email begin (authenticated, mails a link to the account's address). */
  stepUpEmailBegin: RateLimiterBackend;
  /** Step-up email status (authenticated, polled by the tab that began). */
  stepUpEmailStatus: RateLimiterBackend;
  /** Step-up email Resend (authenticated, mails another link). */
  stepUpEmailResend: RateLimiterBackend;
  /**
   * Step-up TOTP complete (authenticated, verifies a code). There is no
   * `begin` — TOTP is challenge-free, so the ceremony is one call.
   */
  stepUpTotpComplete: RateLimiterBackend;
  /** An app step-up request's read, by Musubi's confirm page (authenticated). */
  stepUpRequestRead: RateLimiterBackend;
  /** An app step-up request's confirm (authenticated, spends a step-up token). */
  stepUpRequestConfirm: RateLimiterBackend;
  /** TOTP enrolment begin (authenticated, step-up gated, mints a secret). */
  totpEnrollBegin: RateLimiterBackend;
  /** TOTP enrolment complete (authenticated, verifies the first code). */
  totpEnrollComplete: RateLimiterBackend;
  /** TOTP disable (authenticated, step-up gated). */
  totpDisable: RateLimiterBackend;
  /** TOTP status (authenticated, settings read — mirrors recoveryStatus). */
  totpStatus: RateLimiterBackend;
  /** Session list (authenticated, per-user). */
  sessionList: RateLimiterBackend;
  /** Session revoke (authenticated, per-user). */
  sessionRevoke: RateLimiterBackend;
  /** Email change begin (authenticated, mails a link to the new address). */
  emailChangeBegin: RateLimiterBackend;
  /** Email change status (authenticated, polled by the tab that began). */
  emailChangeStatus: RateLimiterBackend;
  /** Email change Resend (authenticated, mails another link). */
  emailChangeResend: RateLimiterBackend;
  /** Email change complete (authenticated, confirmed link + step-up). */
  emailChangeComplete: RateLimiterBackend;
  /** Security event list (authenticated, per-user). */
  securityEventList: RateLimiterBackend;
  /** Security event acknowledge (authenticated, per-user). */
  securityEventAck: RateLimiterBackend;
  /** Passkey list (authenticated, per-user). */
  passkeyList: RateLimiterBackend;
  /** Passkey rename (authenticated, per-user). */
  passkeyRename: RateLimiterBackend;
  /** Passkey delete (authenticated, per-user — step-up is the primary gate). */
  passkeyDelete: RateLimiterBackend;
  /** Cross-device login begin (unauthenticated, per-IP). */
  crossDeviceBegin: RateLimiterBackend;
  /** Cross-device login poll (unauthenticated, per-IP — higher budget for 2s polling). */
  crossDevicePoll: RateLimiterBackend;
  /** Cross-device login approve (authenticated, per-IP). */
  crossDeviceApprove: RateLimiterBackend;
  /** Cross-device login reject (authenticated, per-IP). */
  crossDeviceReject: RateLimiterBackend;
  /**
   * OIDC authorization endpoint (per-IP). A top-level navigation, so the
   * budget covers a person bouncing between two or three relying parties
   * rather than a script.
   */
  oidcAuthorize: RateLimiterBackend;
  /** Consent-screen context read (per-IP — one call per screen, plus reloads). */
  oidcAuthorizeContext: RateLimiterBackend;
  /** Consent decision (per-IP — a request id is single-use, so retries are few). */
  oidcAuthorizeDecision: RateLimiterBackend;
  /**
   * OIDC token exchange (per-IP). Server-to-server, so the IP is the relying
   * party's, not a person's — the budget is a brake on a broken client, and
   * the real defence is that a code is single-use and bound to its PKCE
   * verifier.
   */
  oidcToken: RateLimiterBackend;
  /** Connections list (authenticated, settings read — mirrors sessionList). */
  oidcConnectionsList: RateLimiterBackend;
  /** Connections revoke (authenticated, infrequent settings write). */
  oidcConnectionsRevoke: RateLimiterBackend;
  /**
   * Client registration (authenticated, hour-window). Each call mints a
   * durable credential row, so the budget mirrors emailChangeBegin's shape:
   * a person registers a handful ever, a script gets stopped.
   */
  oidcClientCreate: RateLimiterBackend;
  /** Owned-client list (authenticated, settings read). */
  oidcClientList: RateLimiterBackend;
  /** Owned-client disable (authenticated, infrequent settings write). */
  oidcClientDisable: RateLimiterBackend;
}>;

export const MINUTE = duration({ minutes: 1 });
export const HOUR = duration({ hours: 1 });
export const DAY = duration({ hours: 24 });

/**
 * One limiter's budget: at most `maxRequests` hits in a fixed window of
 * `window` that starts at the first hit.
 */
export interface RateLimitBudget {
  readonly maxRequests: number;
  readonly window: Temporal.Duration;
}

/**
 * An auth limiter's budget plus `ns`, the endpoint's name. The name prefixes
 * the key on a native binding (`<ns>:<ip>`) and names the coordination store
 * (`auth.<ns>`), so two endpoints never share a counter.
 */
export interface AuthRateLimitBudget extends RateLimitBudget {
  readonly ns: string;
}

/**
 * The budget of every auth limiter, and the only place one is set. Every
 * builder reads it: the in-memory bundle below, the coordination-store bundle
 * and the native-binding selection (`lib/native-rate-limiters.ts`), whose
 * `[[ratelimits]]` limits in `wrangler.toml` a test holds to these numbers.
 *
 * Per-IP throughout. The baseline is 5 a minute on endpoints that send mail
 * and 10 on endpoints that check a code or an assertion.
 */
export const AUTH_RATE_LIMITS = {
  registerBegin: { ns: "register_begin", maxRequests: 5, window: MINUTE },
  registerStatus: { ns: "register_status", maxRequests: 60, window: MINUTE },
  registerResend: { ns: "register_resend", maxRequests: 5, window: MINUTE },
  emailVerificationNonce: {
    ns: "email_verification_nonce",
    maxRequests: 30,
    window: MINUTE,
  },
  emailLinkConfirm: { ns: "email_link_confirm", maxRequests: 10, window: MINUTE },
  emailLinkCandidates: { ns: "email_link_candidates", maxRequests: 20, window: MINUTE },
  handleCheck: { ns: "handle_check", maxRequests: 30, window: MINUTE },
  tokenRefresh: { ns: "token_refresh", maxRequests: 60, window: MINUTE },
  logout: { ns: "logout", maxRequests: 30, window: MINUTE },
  passkeyLoginBegin: { ns: "passkey_login_begin", maxRequests: 60, window: MINUTE },
  passkeyLoginComplete: { ns: "passkey_login_complete", maxRequests: 20, window: MINUTE },
  passkeyRegisterBegin: { ns: "passkey_register_begin", maxRequests: 10, window: MINUTE },
  passkeyRegisterComplete: {
    ns: "passkey_register_complete",
    maxRequests: 10,
    window: MINUTE,
  },
  profileSwitch: { ns: "profile_switch", maxRequests: 10, window: MINUTE },
  profileList: { ns: "profile_list", maxRequests: 10, window: MINUTE },
  recoveryGenerate: { ns: "recovery_generate", maxRequests: 10, window: HOUR },
  recoveryStatus: { ns: "recovery_status", maxRequests: 30, window: MINUTE },
  recoveryComplete: { ns: "recovery_complete", maxRequests: 5, window: HOUR },
  recoveryEmailBegin: { ns: "recovery_email_begin", maxRequests: 5, window: HOUR },
  recoveryEmailStatus: { ns: "recovery_email_status", maxRequests: 60, window: MINUTE },
  recoveryEmailResend: { ns: "recovery_email_resend", maxRequests: 5, window: MINUTE },
  recoveryTotpComplete: { ns: "recovery_totp_complete", maxRequests: 10, window: MINUTE },
  recoveryDisown: { ns: "recovery_disown", maxRequests: 10, window: MINUTE },
  recoveryEnd: { ns: "recovery_end", maxRequests: 10, window: MINUTE },
  stepUpPasskeyBegin: { ns: "step_up_passkey_begin", maxRequests: 10, window: MINUTE },
  stepUpPasskeyComplete: { ns: "step_up_passkey_complete", maxRequests: 10, window: MINUTE },
  stepUpEmailBegin: { ns: "step_up_email_begin", maxRequests: 5, window: MINUTE },
  stepUpEmailStatus: { ns: "step_up_email_status", maxRequests: 60, window: MINUTE },
  stepUpEmailResend: { ns: "step_up_email_resend", maxRequests: 5, window: MINUTE },
  stepUpTotpComplete: { ns: "step_up_totp_complete", maxRequests: 10, window: MINUTE },
  stepUpRequestRead: { ns: "step_up_request_read", maxRequests: 30, window: MINUTE },
  stepUpRequestConfirm: { ns: "step_up_request_confirm", maxRequests: 10, window: MINUTE },
  totpEnrollBegin: { ns: "totp_enroll_begin", maxRequests: 5, window: MINUTE },
  totpEnrollComplete: { ns: "totp_enroll_complete", maxRequests: 10, window: MINUTE },
  totpDisable: { ns: "totp_disable", maxRequests: 10, window: MINUTE },
  totpStatus: { ns: "totp_status", maxRequests: 30, window: MINUTE },
  sessionList: { ns: "session_list", maxRequests: 30, window: MINUTE },
  sessionRevoke: { ns: "session_revoke", maxRequests: 10, window: MINUTE },
  emailChangeBegin: { ns: "email_change_begin", maxRequests: 3, window: HOUR },
  emailChangeStatus: { ns: "email_change_status", maxRequests: 60, window: MINUTE },
  emailChangeResend: { ns: "email_change_resend", maxRequests: 5, window: MINUTE },
  emailChangeComplete: { ns: "email_change_complete", maxRequests: 10, window: MINUTE },
  securityEventList: { ns: "security_event_list", maxRequests: 30, window: MINUTE },
  securityEventAck: { ns: "security_event_ack", maxRequests: 10, window: MINUTE },
  passkeyList: { ns: "passkey_list", maxRequests: 30, window: MINUTE },
  passkeyRename: { ns: "passkey_rename", maxRequests: 20, window: MINUTE },
  passkeyDelete: { ns: "passkey_delete", maxRequests: 10, window: MINUTE },
  crossDeviceBegin: { ns: "cross_device_begin", maxRequests: 5, window: MINUTE },
  crossDevicePoll: { ns: "cross_device_poll", maxRequests: 60, window: MINUTE },
  crossDeviceApprove: { ns: "cross_device_approve", maxRequests: 10, window: MINUTE },
  crossDeviceReject: { ns: "cross_device_reject", maxRequests: 10, window: MINUTE },
  oidcAuthorize: { ns: "oidc_authorize", maxRequests: 20, window: MINUTE },
  oidcAuthorizeContext: { ns: "oidc_authorize_context", maxRequests: 60, window: MINUTE },
  oidcAuthorizeDecision: { ns: "oidc_authorize_decision", maxRequests: 10, window: MINUTE },
  oidcToken: { ns: "oidc_token", maxRequests: 60, window: MINUTE },
  oidcConnectionsList: { ns: "oidc_connections_list", maxRequests: 30, window: MINUTE },
  oidcConnectionsRevoke: { ns: "oidc_connections_revoke", maxRequests: 10, window: MINUTE },
  oidcClientCreate: { ns: "oidc_client_create", maxRequests: 5, window: HOUR },
  oidcClientList: { ns: "oidc_client_list", maxRequests: 30, window: MINUTE },
  oidcClientDisable: { ns: "oidc_client_disable", maxRequests: 10, window: MINUTE },
} as const satisfies { readonly [K in keyof AuthRateLimiters]: AuthRateLimitBudget };

/** The name every auth limiter's coordination store takes: `auth.<ns>`. */
export type AuthLimiterStoreName =
  `auth.${(typeof AUTH_RATE_LIMITS)[keyof typeof AUTH_RATE_LIMITS]["ns"]}`;

/**
 * A limiter outside the auth routes: its budget plus `store`, the name of the
 * coordination store that holds its counters.
 */
export interface NamedRateLimitBudget extends RateLimitBudget {
  readonly store: string;
}

/**
 * Every other limiter's budget, and the only place one is set. Same readers
 * as {@link AUTH_RATE_LIMITS}.
 */
export const OSN_RATE_LIMITS = {
  graphWrite: { store: "graph.write", maxRequests: 60, window: MINUTE },
  orgWrite: { store: "org.write", maxRequests: 60, window: MINUTE },
  orgInvite: { store: "org.invite", maxRequests: 20, window: MINUTE },
  orgInviteEmail: { store: "org.invite_email", maxRequests: 100, window: DAY },
  recommendationSuggest: { store: "recs.read", maxRequests: 20, window: MINUTE },
  recommendationSearch: { store: "recs.search", maxRequests: 60, window: MINUTE },
  profileCreate: { store: "profile.create", maxRequests: 5, window: MINUTE },
  profileDelete: { store: "profile.delete", maxRequests: 5, window: MINUTE },
  profileSetDefault: { store: "profile.set_default", maxRequests: 10, window: MINUTE },
  profileUpdate: { store: "profile.update", maxRequests: 10, window: MINUTE },
  healthCoordination: { store: "health.coordination", maxRequests: 10, window: MINUTE },
  accountExport: { store: "account.export", maxRequests: 1, window: DAY },
  accountExportIp: { store: "account.export_ip", maxRequests: 30, window: MINUTE },
  arcJwksIp: { store: "arc.jwks_ip", maxRequests: 30, window: MINUTE },
  arcJwksIpHour: { store: "arc.jwks_ip_hour", maxRequests: 60, window: HOUR },
  accountDelete: { store: "account.delete", maxRequests: 5, window: HOUR },
  accountRestore: { store: "account.restore", maxRequests: 10, window: HOUR },
  accountDeletionStatus: {
    store: "account.deletion_status",
    maxRequests: 30,
    window: MINUTE,
  },
  accountDataLink: { store: "account.data_link", maxRequests: 3, window: DAY },
  profileSwitchCap: {
    store: "auth.profile_switch_cap",
    maxRequests: PROFILE_SWITCH_MAX,
    window: PROFILE_SWITCH_WINDOW,
  },
  emailChangeBeginCap: {
    store: "auth.email_change_begin_cap",
    maxRequests: EMAIL_CHANGE_BEGIN_PER_ACCOUNT_MAX,
    window: EMAIL_CHANGE_BEGIN_PER_ACCOUNT_WINDOW,
  },
  recoveryLinkAddressCap: {
    store: "auth.recovery_link_address_cap",
    maxRequests: RECOVERY_LINKS_PER_ADDRESS_MAX,
    window: RECOVERY_LINKS_PER_ADDRESS_WINDOW,
  },
  recoveryResendCap: {
    store: "auth.recovery_resend_cap",
    maxRequests: RECOVERY_RESENDS_PER_ACCOUNT_MAX,
    window: RECOVERY_RESENDS_PER_ACCOUNT_WINDOW,
  },
  recoveryLinkCeiling: {
    store: "auth.recovery_link_ceiling",
    maxRequests: RECOVERY_LINKS_PER_ACCOUNT_CEILING,
    window: RECOVERY_LINKS_PER_ACCOUNT_CEILING_WINDOW,
  },
  registrationSendCap: {
    store: "auth.registration_send_cap",
    maxRequests: REGISTRATION_SENDS_PER_ADDRESS_MAX,
    window: REGISTRATION_SENDS_PER_ADDRESS_WINDOW,
  },
  registrationFirstLinkCap: {
    store: "auth.registration_first_link_cap",
    maxRequests: REGISTRATION_FIRST_LINKS_MAX,
    window: REGISTRATION_FIRST_LINKS_WINDOW,
  },
  stepUpLinkCeiling: {
    store: "auth.step_up_link_ceiling",
    maxRequests: STEP_UP_LINKS_PER_ACCOUNT_CEILING,
    window: STEP_UP_LINKS_PER_ACCOUNT_CEILING_WINDOW,
  },
  linkResendCap: {
    store: "auth.link_resend_cap",
    maxRequests: LINK_RESENDS_PER_MAILBOX_MAX,
    window: LINK_RESENDS_PER_MAILBOX_WINDOW,
  },
} as const satisfies Readonly<Record<string, NamedRateLimitBudget>>;

/** The name of every non-auth limiter's coordination store. */
export type OsnLimiterStoreName = (typeof OSN_RATE_LIMITS)[keyof typeof OSN_RATE_LIMITS]["store"];

/** An in-memory fixed-window limiter with `budget`. Single process only. */
export const memoryLimiter = (budget: RateLimitBudget): RateLimiterBackend =>
  createRateLimiter({
    maxRequests: budget.maxRequests,
    windowMs: budget.window.total("milliseconds"),
  });

/**
 * The in-memory bundle: one limiter per endpoint, budgets from
 * {@link AUTH_RATE_LIMITS}. The default when `createAuthRoutes` is given none.
 */
export function createDefaultAuthRateLimiters(): AuthRateLimiters {
  const out = {} as { -readonly [K in keyof AuthRateLimiters]: RateLimiterBackend };
  for (const key of Object.keys(AUTH_RATE_LIMITS) as (keyof AuthRateLimiters)[]) {
    out[key] = memoryLimiter(AUTH_RATE_LIMITS[key]);
  }
  return out;
}
