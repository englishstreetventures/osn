---
"@tools/e2e": patch
---

`musubi-step-up-email` changes the email through Musubi's Settings → Security, from an osn-api client address of its own (`EMAIL_CHANGE_ADDRESS`). osn-api refuses the first complete, which carries a spent step-up token; the form steps up again in a new sheet and completes with a new token. Each screen of the change is shot at 320 and 768px, light and dark (`changeEmailShots`).
