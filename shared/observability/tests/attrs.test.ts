import { describe, expect, it } from "vitest";

import type { AuthMethod, AuthRateLimitedEndpoint } from "../src/metrics/attrs";

/**
 * Attribute-union cardinality pins. The unions in `src/metrics/attrs.ts` are
 * load-bearing — widening them silently re-introduces attack surface the
 * passkey-primary work deliberately closed (OTP/magic-link primary login),
 * narrowing them silently drops legitimate values from metric dashboards.
 *
 * Each test uses an exhaustive `satisfies Record<Union, true>` literal to
 * catch compile-time drift, plus a runtime-key snapshot to catch runtime
 * drift in consumers that enumerate the attribute space.
 *
 * The point of the pin is that adding a member costs an argument, not a
 * keystroke. So: **what makes a new `AuthMethod` legitimate.** Not "it is not
 * called OTP" — `email_recovery` is an emailed one-time secret, the family of
 * factor that was removed as a primary login. What separates it is where it
 * lands: its link only verifies the mailbox, and the tab that began gets the
 * restricted session, never an ordinary one.
 * A primary login factor mints an `osn-access` session that reaches every route
 * and every downstream service. The two recovery factors mint a **restricted**
 * one: `aud: "osn-recovery"`, a 15-minute absolute lifetime that rotation
 * carries forward rather than extending, refused by all four verifiers in
 * osn-api and by the three services that verify over JWKS, and accepted by
 * exactly one resolver — `resolvePasskeyEnrollPrincipal`. It can enrol a
 * passkey and do nothing else, and doing so is what lifts the restriction.
 *
 * A future member that does not clear that bar does not belong here, whatever
 * it is called. See `wiki/osn/account-recovery-factors.md` §B.
 */
describe("AuthMethod", () => {
  it("includes exactly the passkey-primary surface plus the restricted recovery factors", () => {
    const members = {
      passkey: true,
      recovery_code: true,
      // Restricted-session recovery only — see the header. Neither of these is
      // a login factor, and neither mints an `osn-access` audience.
      email_recovery: true,
      totp_recovery: true,
      refresh: true,
    } as const satisfies Record<AuthMethod, true>;
    expect(new Set(Object.keys(members))).toEqual(
      new Set(["passkey", "recovery_code", "email_recovery", "totp_recovery", "refresh"]),
    );
    // The negative that still holds: no member names an unrestricted OTP or
    // magic-link primary login.
    expect(Object.keys(members)).not.toContain("otp");
    expect(Object.keys(members)).not.toContain("magic_link");
  });
});

describe("AuthRateLimitedEndpoint", () => {
  it("covers every rate-limited route — no OTP/magic primary surface", () => {
    const members = {
      register_begin: true,
      // Sign-up's emailed link. The candidates read and the confirm only mark
      // an address as proved and never mint a session; the status route hands
      // the session to the tab that began, which holds the claim secret. None
      // is a login.
      register_status: true,
      register_resend: true,
      email_link_confirm: true,
      email_link_candidates: true,
      handle_check: true,
      passkey_login_begin: true,
      passkey_login_complete: true,
      passkey_register_begin: true,
      passkey_register_complete: true,
      profile_switch: true,
      profile_list: true,
      profile_create: true,
      profile_delete: true,
      profile_set_default: true,
      profile_update: true,
      recovery_generate: true,
      recovery_status: true,
      recovery_complete: true,
      // The unauthenticated account-recovery routes. `recovery_email_begin` and
      // `recovery_email_resend` send mail, which is why their links carry a
      // per-ACCOUNT cap as well as these per-IP ones. The email link is
      // confirmed through the shared `email_link_confirm` and only verifies the
      // mailbox; `recovery_email_status` hands the tab that began the
      // RESTRICTED recovery session, which can only enrol a passkey.
      recovery_email_begin: true,
      recovery_email_status: true,
      recovery_email_resend: true,
      recovery_totp_complete: true,
      recovery_disown: true,
      // Ends a restricted session by its own access token; ends nothing else.
      recovery_end: true,
      step_up_passkey_begin: true,
      step_up_passkey_complete: true,
      // Step-up and email change by emailed link. The link only verifies the
      // mailbox; `step_up_email_status` hands the tab that began, signed in as
      // the account that began, a purpose-bound step-up token, and
      // `email_change_complete` needs a step-up token besides. Neither signs
      // anyone in.
      step_up_email_begin: true,
      step_up_email_status: true,
      step_up_email_resend: true,
      session_list: true,
      session_revoke: true,
      email_change_begin: true,
      email_change_status: true,
      email_change_resend: true,
      email_change_complete: true,
      security_event_list: true,
      security_event_ack: true,
      passkey_list: true,
      passkey_rename: true,
      passkey_delete: true,
      cross_device_begin: true,
      cross_device_poll: true,
      cross_device_approve: true,
      cross_device_reject: true,
      account_delete: true,
      account_restore: true,
      account_deletion_status: true,
      account_deletion_preview: true,
      account_data_link: true,
      oidc_authorize: true,
      oidc_authorize_context: true,
      oidc_authorize_decision: true,
      oidc_token: true,
      oidc_connections_list: true,
      oidc_connections_revoke: true,
      oidc_client_create: true,
      oidc_client_list: true,
      oidc_client_disable: true,
      step_up_totp_complete: true,
      step_up_request_read: true,
      step_up_request_confirm: true,
      totp_enroll_begin: true,
      totp_enroll_complete: true,
      totp_disable: true,
      totp_status: true,
    } as const satisfies Record<AuthRateLimitedEndpoint, true>;
    // `satisfies` rejects a key missing from this object and a key the union
    // lacks, so the two cannot drift apart. The count catches what it cannot:
    // an endpoint removed from the union and this object together.
    expect(Object.keys(members)).toHaveLength(66);
    // Negative: primary-login OTP/magic-link endpoints must not reappear. An
    // emailed link that verifies an address is not one: it signs nobody in.
    expect(Object.keys(members)).not.toContain("otp_begin");
    expect(Object.keys(members)).not.toContain("otp_complete");
    expect(Object.keys(members)).not.toContain("magic_begin");
    expect(Object.keys(members)).not.toContain("magic_verify");
  });
});
