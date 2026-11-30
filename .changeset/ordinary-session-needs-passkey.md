---
"@osn/api": minor
"@osn/client": patch
---

An ordinary session counts only on an account that holds a passkey or has a deletion job. On any other account, `POST /token` refuses to renew it (`400 invalid_grant`, marker retracted), `GET /authorize`, its context and its decision read it as signed out, and `POST /profiles/switch` and a cross-device approval refuse it with `409 session_stale`, minting nothing. The check reads in the statement that already reads the session, and the `/token` grant's compare-and-swap holds it again, so a deletion cancelled mid-grant fails the grant as a rotation race; it never deletes the row. An ordinary session enrols the account's first passkey behind a `passkey_register` step-up, stamped by it, except within 72 hours of a recovery, when it needs none and is stamped `recovery`; a sign-up's or a recovery's restricted session is unchanged. The dev sign-in gives its principal a passkey that no authenticator holds, and answers 500 `provisioning_failed` when it cannot. New counter `osn.auth.session.passkeyless_refused{reader}`. `@osn/client`'s `registerBegin` doc says every passkey from a signed-in session takes a step-up.
