---
"@tools/e2e": patch
---

`musubi-passkey` generates recovery codes on Settings → Security, presses Back with them unsaved, finds "Leave without saving your codes?", and checks that Cancel keeps the codes and the address before saving them.
