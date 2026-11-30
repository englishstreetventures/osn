---
"@osn/auth-ui": minor
"@osn/api": minor
"@osn/db": patch
"@musubi/social": patch
"@tools/lab": patch
"@shared/observability": patch
---

Passkeys in Settings: the last passkey's Remove is disabled and described by "You can't remove your last passkey." under the list; Rename opens a field focused on the name, selected, where Enter saves and Escape cancels; adding, renaming and removing a passkey each end in a success toast; dates show the day, and "Last used" is relative ("3 days ago", "Never used"); an account with none says so. A new passkey's default name comes from the device that added it ("Safari on iOS", "Security key", "Phone or tablet"), numbered when the account already holds it ("Chrome on Windows #2"). A passkey's transports are stored and read back only as a list of strings.
