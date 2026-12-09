import type { AuthLimiterStoreName, OsnLimiterStoreName } from "../../routes/auth/limiters";

/** Short-lived ceremony state: challenges, pending codes, parked requests. */
export type CeremonyStoreName =
  | "reg_challenge"
  | "login_challenge"
  | "pending_registration"
  | "step_up_challenge"
  | "pending_email_change"
  | "cross_device"
  | "pending_totp_enroll"
  | "recovery_disown"
  | "oidc_authorize_request"
  | "email_link"
  | "app_step_up";

/** Failed-attempt counters, one per factor, so no factor can lock out another. */
export type LockoutStoreName =
  | "recovery_lockout"
  | "recovery_otp_lockout"
  | "totp_lockout"
  | "registration_link_lockout"
  | "step_up_link_lockout";

export type CoordinationStoreName =
  | CeremonyStoreName
  | LockoutStoreName
  | "step_up_jti"
  | "passkey_challenge_claim"
  | "email_verification_nonce"
  | "health_probe"
  | AuthLimiterStoreName
  | OsnLimiterStoreName;

/** Where a store's state lives: this process, or the shared Durable Object. */
export type CoordinationBackend = "memory" | "durable_object";
