---
"@cire/api": patch
"@cire/db": patch
---

cire's session probe and the invite's account-link box ask osn-api for the signed-in profile's handle, name and photo again once the organiser session's stored ones are five minutes old (`organiser_sessions.profile_checked_at`, a new nullable column). The profile-display lookup aborts its request on a timeout.
