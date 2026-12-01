---
"@osn/api": minor
"@osn/client": major
"@musubi/social": minor
"@tools/lab": patch
---

An account at its profile cap is no longer offered "Add a profile".

- `@osn/api`: `GET /profiles/list` answers `maxProfiles`, the most profiles the account may hold (`accounts.maxProfiles`), beside `profiles`.
- `@osn/client`: `listProfiles()` now resolves to a `ProfileList`, `{ profiles, maxProfiles }`, where it resolved to the array; `maxProfiles` is `null` when the answer names none. `useAuth()` gains `maxProfiles()`, the cap the list on screen came with.
- `@musubi/social`: at the cap, the account menu's "Add a profile" gives way to a row that cannot be chosen, and Settings' button to a line, both saying "You've reached this account's limit of N profiles."
- `@tools/lab`: the auth-ui stories' auth values carry `maxProfiles`.
