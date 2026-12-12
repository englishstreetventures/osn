import { describe, expect, it } from "vitest";

import type { AuthMethod, AuthRateLimitedEndpoint } from "../src/metrics/attrs";

describe("AuthMethod", () => {
  it("includes exactly the passkey-primary surface plus the restricted recovery factors", () => {
    const members = {
      passkey: true,
      recovery_code: true,
      email_recovery: true,
      totp_recovery: true,
      refresh: true,
    } as const satisfies Record<AuthMethod, true>;
    expect(new Set(Object.keys(members))).toEqual(
      new Set(["passkey", "recovery_code", "email_recovery", "totp_recovery", "refresh"]),
    );
    expect(Object.keys(members)).not.toContain("otp");
    expect(Object.keys(members)).not.toContain("magic_link");
  });
});

describe("AuthRateLimitedEndpoint", () => {
  it("covers every rate-limited route — no OTP/magic primary surface", () => {
    const members = {
      register_begin: true,
      register_status: true,
      register_resend: true,
      email_verification_nonce: true,
      email_link_confirm: true,
      email_link_candidates: true,
      handle_check: true,
      token_refresh: true,
      logout: true,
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
      recovery_email_begin: true,
      recovery_email_status: true,
      recovery_email_resend: true,
      recovery_totp_complete: true,
      recovery_disown: true,
      recovery_end: true,
      step_up_passkey_begin: true,
      step_up_passkey_complete: true,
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
    expect(Object.keys(members)).toHaveLength(69);
    expect(Object.keys(members)).not.toContain("otp_begin");
    expect(Object.keys(members)).not.toContain("otp_complete");
    expect(Object.keys(members)).not.toContain("magic_begin");
    expect(Object.keys(members)).not.toContain("magic_verify");
  });
});
