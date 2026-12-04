---
"@pulse/api": patch
"@pulse/db": patch
"@osn/api": patch
---

Pulse records an event's or series' creator name from osn-api at creation, and its web session cookie no longer carries the name stored at sign-in. The session probe asks osn-api for the profile's handle, name and avatar again once the stored ones are five minutes old (`pulse_web_sessions.profile_checked_at`, a new nullable column). osn-api's example env sets `OSN_ACCESS_TOKEN_TTL=300`, the value every deployed tier already uses.
