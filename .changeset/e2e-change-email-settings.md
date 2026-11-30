---
"@tools/e2e": patch
---

`musubi-step-up-email` changes the email on the Security tab of Musubi's Settings, from an osn-api client address of its own (`EMAIL_CHANGE_ADDRESS`). osn-api refuses the first complete, which carries a step-up token minted for another ceremony; the form steps up again in a new sheet and completes with a new token. Each screen of the change is shot at 320 and 768px, light and dark (`changeEmailShots`), checking nothing runs past the screen or the section.
