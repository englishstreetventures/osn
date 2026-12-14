/**
 * Canonical string-literal unions for common metric attributes.
 *
 * Rule: every metric attribute value MUST be a bounded union (closed set
 * of strings known at compile time). This is how we prevent cardinality
 * explosions — the type system rejects `profileId: string`, `requestId: string`,
 * or any other unbounded field.
 *
 * If you need a new union, add it here and export it. Do NOT widen any
 * existing union without thinking about cardinality impact.
 */

export const RESULT_VALUES = [
  "ok",
  "error",
  "unauthorized",
  "forbidden",
  "not_found",
  "rate_limited",
  "validation_error",
  "conflict",
] as const;

/** Generic outcome for any operation. Keep the set small. */
export type Result = (typeof RESULT_VALUES)[number];

/**
 * HTTP request methods, the OpenTelemetry HTTP semantic conventions' set.
 * Any other method is recorded as `_OTHER`.
 */
export const HTTP_METHOD_VALUES = [
  "CONNECT",
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
  "TRACE",
  "_OTHER",
] as const;

export type HttpMethod = (typeof HTTP_METHOD_VALUES)[number];

/**
 * Auth methods supported by OSN Core. Passkey (incl. security keys) is the only
 * primary login factor; refresh tracks token refresh cycles. The other three are
 * account recovery, and none of them is a login factor.
 *
 * `recovery_code` mints an ordinary session. `email_recovery` and
 * `totp_recovery` mint a **restricted** one — `aud: "osn-recovery"`, 15-minute
 * absolute lifetime, rejected by every verifier in this service and in the three
 * downstream services, and able to do exactly one thing: enrol a passkey. So
 * neither reinstates the OTP primary login `[[passkey-primary]]` removed; see
 * `wiki/osn/account-recovery-factors.md` §B.
 */
export type AuthMethod =
  | "passkey"
  | "recovery_code"
  | "email_recovery"
  | "totp_recovery"
  | "refresh";

/** Registration funnel steps. */
export type RegisterStep = "begin" | "resend" | "passkey_enroll" | "complete";

/** ARC token verification outcomes — used for S2S security dashboards. */
export type ArcVerifyResult =
  | "ok"
  | "expired"
  | "bad_signature"
  | "unknown_issuer"
  | "revoked_key"
  | "scope_denied"
  | "audience_mismatch"
  | "malformed";

/** Social graph state-changing actions. */
export type GraphConnectionAction = "request" | "accept" | "reject" | "remove";

/** Social graph block actions. */
export type GraphBlockAction = "add" | "remove";

/** Event lifecycle states (mirrors Pulse events schema). */
export type EventStatus = "upcoming" | "ongoing" | "maybe_finished" | "finished" | "cancelled";

/** Organisation CRUD actions. */
export type OrgAction = "create" | "update" | "delete" | "decline_ownership";

/**
 * Organisation membership state-changing actions: an admin's invite, the
 * invitee's accept or decline, an admin's withdraw, a member leaving, the
 * owner's offer of the organisation, an admin's removal, the owner's role
 * change.
 */
export type OrgMemberAction =
  | "invite"
  | "accept"
  | "decline"
  | "withdraw"
  | "leave"
  | "offer_ownership"
  | "remove"
  | "update_role";

/** What an organisation invite offers: membership, or the organisation itself. */
export type OrgInviteKind = "member" | "ownership";

/** Profile switching actions (P2 multi-account). */
export type ProfileSwitchAction = "switch" | "list";

/** Profile CRUD actions (P3 multi-account). */
export type ProfileCrudAction = "create" | "delete" | "set_default" | "update";

/** Tables affected by cascade profile delete (P3). */
export type ProfileDeleteCascadeTable = "connections" | "blocks" | "org_members";

/** Security events that trigger session invalidation (H1). */
export type SecurityInvalidationTrigger =
  | "passkey_register"
  | "passkey_delete"
  | "email_change"
  | "recovery_code_generate"
  | "recovery_code_consume"
  | "account_recovered"
  | "recovery_disowned"
  | "session_revoke"
  | "session_revoke_all";

/**
 * Step-up (sudo mode) factor presented by the caller. `otp` is the emailed
 * factor — a link to the account's address since codes went — and keeps its
 * name because passkey rows store it as their provenance.
 */
export type StepUpFactor = "passkey" | "otp" | "totp" | "recovery_code";

/**
 * TOTP (RFC 6238) operations, for the operation counter and the span name.
 * `verify` covers every code check — step-up today, recovery once that lands —
 * so the funnel does not have to grow a value per entry point.
 */
export type TotpOp = "enroll_begin" | "enroll_complete" | "disable" | "status" | "verify";

/**
 * Outcome of a TOTP code check. The route answers the same generic error for
 * every failure — which one it was must be visible on a dashboard and nowhere
 * on the wire, or the response becomes an oracle for whether an account has a
 * second factor.
 */
export type TotpVerifyResult =
  | "ok"
  | "invalid"
  | "replayed"
  | "not_enrolled"
  | "locked_out"
  | "unreadable";

/**
 * Outcome of moving one TOTP credential onto the current encryption key, which
 * happens lazily on a successful verify. `ok` counts a row drained off the
 * outgoing key — the number an operator watches to know a rotation is finished;
 * `failed` means the row kept verifying but stayed where it was.
 */
export type TotpRekeyResult = "ok" | "failed";

/** Step-up ceremony steps, for attempt funnel counters and span names. */
export type StepUpStep = "begin" | "resend" | "complete";

/**
 * Purpose claim embedded in step-up tokens. Lets one token mint serve
 * multiple sensitive operations while still enforcing that each operation
 * verifies its own purpose. New entries here MUST be matched in osn-api's
 * verifier and any downstream `/internal/step-up/verify` callers.
 */
export type StepUpPurpose =
  | "recovery_generate"
  | "passkey_register"
  | "passkey_delete"
  | "email_change"
  | "security_event_ack"
  | "account_delete"
  | "account_export"
  | "account_restore"
  | "totp_enroll"
  | "totp_disable"
  | "cross_device_approve"
  | "pulse_app_delete"
  | "zap_app_delete"
  | "cire_app_delete";

/** Step-up verification outcomes on protected endpoints. */
export type StepUpVerifyResult =
  | "ok"
  | "missing"
  | "invalid"
  | "expired"
  | "wrong_audience"
  | "wrong_subject"
  | "wrong_purpose"
  | "jti_replay"
  | "amr_not_allowed"
  | "provenance_blocked"
  | "session_ended";

/**
 * Session-management actions initiated by the caller. `end_recovery` is a
 * restricted session ended by its own access token (`POST /login/recovery/end`).
 */
export type SessionAction = "list" | "revoke" | "revoke_all" | "end_recovery";

/** Email-change ceremony steps, for funnel counters. */
export type EmailChangeStep = "begin" | "resend" | "complete";

/**
 * Account-recovery operation steps. The first two are the recovery-code
 * ceremony (Copenhagen Book M2); the email steps are the emailed link (begin,
 * a Resend, and the claim that mints the restricted recovery session), and
 * `totp_complete` the authenticator code that mints the same session.
 */
export type RecoveryCodeStep =
  | "generate"
  | "consume"
  | "email_begin"
  | "email_resend"
  | "email_complete"
  | "totp_complete"
  | "disown";

/**
 * Why the post-recovery cooldown refused an action. The first three answer the
 * caller with the same generic error, so the dashboard is the only place they
 * are told apart. `app_delete_refused` is a passkey inside its 72-hour hold, or
 * one that names no credential, asked to remove an app's data; Musubi's confirm
 * page tells the person when a held passkey can be used.
 */
export type RecoveryCooldownOutcome =
  | "second_recovery_refused"
  | "passkey_mutation_refused"
  | "email_change_refused"
  | "recovery_generate_refused"
  | "totp_mutation_refused"
  | "account_export_refused"
  | "app_delete_refused";

/**
 * Outcome of `POST /recovery/disown`. Every one answers 202 except
 * `revoke_failed`, including `store_error` — a token that cannot be read
 * revokes nothing, and the caller must not be able to tell that apart from a
 * token that was simply wrong.
 *
 * `accepted` and `kept_last_passkey` are the only two that mean the writes
 * landed. Nothing else may be counted as the lever having fired: this is the
 * one signal that separates a real revocation from a no-op, and a disown that
 * revoked nothing while reporting success is indistinguishable from one that
 * was never needed.
 */
export type RecoveryDisownResult =
  | "accepted"
  | "invalid"
  | "kept_last_passkey"
  | "store_error"
  | "revoke_failed";

/**
 * Outcome of `POST /login/recovery/end`. Every call answers 204, so this is
 * what tells an end from a call that found nothing to end: a token whose
 * session is already gone, lifted by a passkey, or named by no restricted
 * session of its account.
 */
export type RecoverySessionEndResult = "ended" | "none";

/** Recovery code consume outcomes. */
export type RecoveryCodeConsumeResult = "success" | "invalid" | "used";

/**
 * How an enrolment from a restricted recovery session fared against the passkey
 * ceiling. Emitted once per completed enrolment, from the `complete` side only —
 * `begin` no longer reaches this decision at all, and counting both would double
 * every ceremony.
 *
 * None of the three is a refusal. A recovery enrolment is never refused for want
 * of a slot; the three values say what it cost.
 */
export type RecoveryPasskeyReclaimResult = "headroom_used" | "reclaimed" | "ceiling_yielded";

/**
 * Out-of-band security event kinds (M-PK1b). Mirrors the `kind` column on
 * the `security_events` table; new entries here MUST be matched by the
 * service layer, otherwise the counter attribute will fall outside the
 * bounded union. `@osn/client` lists the same kinds for the banner's
 * headlines; its `security-event-kinds-contract` test fails when the two part.
 */
export const SECURITY_EVENT_KIND_VALUES = [
  "recovery_code_generate",
  "recovery_code_consume",
  "recovery_code_lockout",
  "account_recovered",
  "recovery_otp_lockout",
  "recovery_link_declined",
  "step_up_link_lockout",
  "step_up_link_declined",
  "passkey_register",
  "passkey_delete",
  "passkey_reclaimed",
  "recovery_disowned",
  "totp_enrolled",
  "totp_disabled",
  "cross_device_login",
  "account_deletion_scheduled",
  "account_deletion_cancelled",
  "account_deletion_completed",
  "app_deletion_scheduled",
  "app_deletion_cancelled",
  "app_deletion_completed",
  "email_changed",
] as const;

/** One kind of out-of-band security event. */
export type SecurityEventKind = (typeof SECURITY_EVENT_KIND_VALUES)[number];

/** Apps a user can opt in/out of independently (Phase 1 surfaces). */
export type AppEnrollmentApp = "pulse" | "zap";

/** Phase of the deletion lifecycle, used for histogram buckets. */
export type DeletionPhase = "soft" | "hard";

/** Outcome of a deletion request, including pre-flight rejections. */
export type DeletionRequestResult =
  | "ok"
  | "already_pending"
  | "step_up_failed"
  | "rate_limited"
  | "could_not_check"
  | "stale_choices"
  | "error";

/**
 * Final disposition of a deletion lifecycle event. `hard_failed`: a hard
 * delete the sweep tried and could not finish; the sweep tries it again later.
 */
export type DeletionCompletedResult = "soft" | "hard" | "hard_failed" | "cancelled";

/** Source that triggered a deletion completion event. */
export type DeletionCompletedSource = "user" | "sweeper" | "minor_runbook" | "admin";

/** Per-bridge fan-out outcome during cross-service deletion. */
export type DeletionFanoutService = "pulse" | "zap" | "cire";
export type DeletionFanoutResult = "ok" | "timeout" | "error" | "skipped";

/**
 * Caller-initiated passkey management actions (M-PK). Keep the list tight —
 * this attribute appears on counter + histogram dashboards that slice by
 * action, so additions raise cardinality linearly.
 */
export type PasskeyAction = "list" | "rename" | "delete";

/** Result of an attempted security-event email notification. */
export type SecurityEventNotifyResult = "sent" | "failed" | "skipped";

/** Origin guard CSRF rejection reasons (M1). */
export type OriginGuardRejectionReason = "missing" | "mismatch";

/** Cross-device login protocol steps. */
export type CrossDeviceStep = "begin" | "poll" | "approve" | "reject";

/** The flows that prove an address with an emailed link. */
export type EmailLinkFlow = "registration" | "recovery" | "step_up" | "email_change";

/**
 * What a confirm of an emailed link did: approved the request, answered an
 * accepted confirm or decline sent again (`repeat`), refused it, refused it
 * and wiped the request (the wrong secret that reached the cap), or ended the
 * request because the pick was not the waiting screen's number (`wrong_pick`)
 * or the reader said they did not ask for it (`declined`). Never the number
 * itself.
 */
export type EmailLinkConfirmOutcome =
  | "confirmed"
  | "repeat"
  | "refused"
  | "wiped"
  | "wrong_pick"
  | "declined";

/**
 * What became of one emailed link: sent, held back by a per-address limit
 * (`capped`), not sent because an account has the address or the handle by
 * the time it would go (`taken`), or failed.
 */
export type EmailLinkSendResult = "sent" | "capped" | "taken" | "failed";

/**
 * What became of a browser Email Verification API token sent with a sign-up:
 * accepted (`verified`), or refused because it did not parse or lacked a claim
 * (`malformed`), its issuer could not be found or fetched safely (`issuer`),
 * no issuer key verified it (`signature`), its key binding failed — audience,
 * nonce, hash or holder key (`binding`), it named another address (`email`),
 * it was too old or not yet valid (`expired`), its nonce was already used
 * (`replayed`), or the lookup timed out or a store did not answer
 * (`unavailable`). Never the token, the address or the issuer.
 */
export type EmailVerificationTokenOutcome =
  | "verified"
  | "malformed"
  | "issuer"
  | "signature"
  | "binding"
  | "email"
  | "expired"
  | "replayed"
  | "unavailable";

/**
 * Outcome of a call to the OIDC authorization endpoint. Mirrors the OAuth
 * error codes we are allowed to emit, plus the two success shapes: straight
 * back to the relying party with a code, or handed to the consent UI.
 */
export type OidcAuthorizeResult =
  | "redirected"
  | "interaction"
  | "login_required"
  | "consent_required"
  | "access_denied"
  | "invalid_request"
  | "invalid_client"
  | "server_error";

/** Outcome of an OIDC token exchange. */
export type OidcTokenResult = "ok" | "invalid_grant" | "invalid_client" | "invalid_request";

/** Whether the relying party belongs to us. Two values — safe to dimension by. */
export type OidcClientKind = "first_party" | "third_party";

/** Auth endpoints subject to IP-based rate limiting. */
export type AuthRateLimitedEndpoint =
  | "register_begin"
  | "register_status"
  | "register_resend"
  | "email_verification_nonce"
  | "email_link_confirm"
  | "email_link_candidates"
  | "handle_check"
  | "token_refresh"
  | "logout"
  | "passkey_login_begin"
  | "passkey_login_complete"
  | "passkey_register_begin"
  | "passkey_register_complete"
  | "profile_switch"
  | "profile_list"
  | "profile_create"
  | "profile_delete"
  | "profile_set_default"
  | "profile_update"
  | "recovery_generate"
  | "recovery_status"
  | "recovery_complete"
  | "recovery_email_begin"
  | "recovery_email_status"
  | "recovery_email_resend"
  | "recovery_totp_complete"
  | "recovery_disown"
  | "recovery_end"
  | "step_up_passkey_begin"
  | "step_up_passkey_complete"
  | "step_up_email_begin"
  | "step_up_email_status"
  | "step_up_email_resend"
  | "step_up_totp_complete"
  | "step_up_request_read"
  | "step_up_request_confirm"
  | "totp_enroll_begin"
  | "totp_enroll_complete"
  | "totp_disable"
  | "totp_status"
  | "session_list"
  | "session_revoke"
  | "email_change_begin"
  | "email_change_status"
  | "email_change_resend"
  | "email_change_complete"
  | "security_event_list"
  | "security_event_ack"
  | "passkey_list"
  | "passkey_rename"
  | "passkey_delete"
  | "cross_device_begin"
  | "cross_device_poll"
  | "cross_device_approve"
  | "cross_device_reject"
  | "account_delete"
  | "account_restore"
  | "account_deletion_status"
  | "account_deletion_preview"
  | "account_data_link"
  | "oidc_authorize"
  | "oidc_authorize_context"
  | "oidc_authorize_decision"
  | "oidc_token"
  | "oidc_connections_list"
  | "oidc_connections_revoke"
  | "oidc_client_create"
  | "oidc_client_list"
  | "oidc_client_disable";
