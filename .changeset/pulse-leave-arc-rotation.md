---
"@pulse/api": patch
"@tools/e2e": patch
---

pulse-api's leave-app ARC key (step-up verify, app-enrollment join and leave) is replaced before it expires: the Bun host registers each new key with osn-api, with the full pulse-api scope string, before it signs anything. A registration that fails, at boot or at a rotation, is retried in the background, 5 seconds then doubling up to 5 minutes, with a fresh key each time, while the current key keeps signing; a registration with no answer in 10 seconds counts as failed, and each failure logs a warning. `PULSE_LEAVE_ARC_KEY_TTL_HOURS` is read when each key is made and kept between 10 minutes and about 24.8 days. The E2E launcher's comment says pulse-api retries a failed leave-app registration.
