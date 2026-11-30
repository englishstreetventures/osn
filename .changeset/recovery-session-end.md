---
"@osn/api": minor
"@osn/client": minor
"@osn/auth-ui": patch
"@shared/observability": minor
"@musubi/social": patch
"@tools/lab": patch
"@tools/e2e": patch
---

`POST /login/recovery/end` ends a restricted session by its own access token: it deletes the restricted sessions of the family the token's `osn_sid` names, live or renewed since, and clears the session cookie and its marker only when the cookie names that family. It answers 204 whatever it finds, and has its own per-IP limit of 10 a minute. `@osn/client`'s `RecoveryClient` gains `endRecoverySession({ accessToken })`. `RecoveryLoginForm` sends it whenever it lets a held session go without a passkey: Leave, Start again, the timed-out screen, the form unmounting, and a recovery answer that lands after the form has gone. `@shared/observability` adds the `recovery_end` rate-limited endpoint, the `end_recovery` session action and `RecoverySessionEndResult`, counted as `osn.auth.recovery.session_end`. The lab's recovery stubs carry the new method. The `musubi-recovery-leave` flow leaves a recovery session without a passkey and checks the end call, the cleared cookie, and that the cookie put back renews nothing; each recovery flow recovers an account of its own.
