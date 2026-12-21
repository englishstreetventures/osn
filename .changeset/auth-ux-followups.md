---
"@cire/api": patch
"@cire/host": patch
"@cire/ui": patch
"@cire/vendor": patch
"@musubi/social": patch
"@osn/auth-ui": patch
"@osn/client": patch
"@pulse/api": patch
"@pulse/web": patch
"@shared/rp-auth": patch
"@tools/e2e": patch
---

Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: persist tab-scoped email-link and wait state across mobile reloads, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, preserve sibling tabs on same-profile re-authentication, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
