---
"@tools/e2e": patch
---

`musubi-passkey` checks that osn-api lists a renewed device's sign-in time before its last use, and that each session row reads "Signed in today at {time}" and "Last used today at {time}".
