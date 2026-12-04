---
"@osn/api": minor
"@osn/client": minor
"@musubi/social": minor
"@shared/observability": patch
"@tools/lab": patch
---

A profile's display name can be changed from Musubi's Settings, and every route that takes one holds it to one rule.

- `@osn/api`: `PATCH /profiles/:profileId` with `{ display_name }` changes the display name of a profile of the caller's account and answers `{ profile }` as it now stands. Another account's profile, one that does not exist and one whose account's deletion is pending all get `400 invalid_request`; it is rate limited per IP, ten a minute. Profile create, the new route and sign-up's `/register/begin` refuse a display name over 100 characters with `422`, and store it trimmed, with none for a name of spaces.
- `@osn/client`: `updateProfile(profileId, { displayName })` on the auth service, and on `useAuth()`, which writes the answer into `profiles()` in place, keeping the cap; a list that was out when a rename landed is listed again rather than shown. `DISPLAY_NAME_MAX_LENGTH` is the bound.
- `@musubi/social`: Settings → Profile's "Edit name" changes the display name in place; the new name shows at once in the card, the account menu and the profile list.
- `@shared/observability`: `ProfileCrudAction` gains `"update"` and `AuthRateLimitedEndpoint` gains `"profile_update"`.
- `@tools/lab`: the auth-ui stories' auth values carry `updateProfile`.
