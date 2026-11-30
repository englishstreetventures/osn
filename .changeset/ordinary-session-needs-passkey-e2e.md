---
"@tools/e2e": patch
---

Seeded people whose sessions the flows use hold seeded passkeys, whose keys derive from the passkey's id (`src/passkey.ts`); `addVirtualAuthenticator(page).hold` gives a page's authenticator one. `musubi-account-deletion`, `cire-remove-my-data` and `musubi-step-up-email` hold such a passkey instead of enrolling a first one from an ordinary session.
