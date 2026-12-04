---
"@tools/e2e": patch
---

`musubi-passkey` lowers its account's cap to one under a list that still offers "Add a profile", and checks that the create is refused in the sheet with "You've reached this account's limit of profiles.", the handle not marked wrong and no profile list read, shot into `screenshots/musubi-profile-cap/`; then raises the cap to two and makes the second profile from the same sheet.
