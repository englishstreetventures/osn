---
"@pulse/api": patch
"@osn/db": patch
"@shared/crypto": patch
---

A new Pulse event or series stores its creator's name only after the display-name rule from `@osn/db/display-name` accepts it, the rule osn-api applies to its own column. Whether the name comes from osn-api or, when osn-api does not answer, from the caller's token, a refused name gives way to the next one the caller has (osn-api's display name, then `@handle`; or the token's display name, `@handle`, then the email's local part), the stored name is trimmed, and a row holds no name when none is left. `@pulse/api` now depends on `@osn/db` for that one module, which imports nothing; an oxlint override refuses every other `@osn/api` or `@osn/db` import in `pulse/api/src`.

pulse-api reads `OSN_API_URL` at each call through `osnApiUrl()` (`lib/osn-api-url.ts`), in the graph bridge, the leave-Pulse bridge and the leave-app key registration, instead of once at module load, where workerd's `process.env` is empty. Outside local development — `OSN_ENV` set to anything but `local`, or `NODE_ENV=production` — an origin that is not `https:` fails the call. `@shared/crypto/testing`'s `makeAccessTokenSigner` takes optional `handle` and `displayName` claims, as osn-api mints them.
