---
"@osn/auth-ui": minor
"@musubi/social": patch
---

The authenticator app's setup key shows in groups of four, with Copy beside it: Copy, or a copy of a selection inside the key, puts the key on the clipboard without spaces, "Copied" lands beside the button, and a refused write says so. On a phone the panel's "Add an authenticator app" sits under its intro. Confirm refuses a device name that holds the key. The set-up row reads "Added {day}" and "Last used {when}" or "Never used", as the passkey rows do. `RecoveryCodesView` and `TotpView` share one copy helper.
