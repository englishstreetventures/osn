---
"@cire/api": patch
"@shared/osn-auth-client": patch
"@osn/api": patch
---

Every sign-in to Cire, from the host portal, the vendor portal or an invitation, asks for a musubi sign-in made in the last 12 hours. Someone whose sign-in is older signs in to musubi again. `beginLogin` takes a `maxAge`, and `completeLogin` checks the ID token's `auth_time` against it.
