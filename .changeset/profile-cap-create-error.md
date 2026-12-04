---
"@osn/api": patch
"@osn/client": patch
"@osn/auth-ui": patch
"@musubi/social": patch
---

A profile create past the account's cap says so. `POST /profiles/create` answers an account at its cap with `400 { error: "profile_limit_reached" }`, for any well-formed, unreserved handle and valid display name; every other `400` from the route stays `invalid_request`. `@osn/client` adds the code to `OsnApiErrorCode` with the sentence "You've reached this account's limit of profiles.". `@osn/auth-ui`'s `CreateProfileForm` shows the sentence without marking the handle invalid. Musubi's `DESIGN.md` describes the sheet's refusal.
