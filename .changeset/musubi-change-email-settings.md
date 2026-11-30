---
"@musubi/social": minor
"@osn/auth-ui": patch
"@tools/lab": patch
---

Musubi's Settings → Security changes the account's email: `ChangeEmailForm` mounts last, after the sessions. A change reads the sessions and passkeys again, and Settings → Account shows the new address, with "Change it in Security." under the field; Handle, Email and Profile ID are named by their labels. In `@osn/auth-ui`, `ChangeEmailForm`'s "Send a link" is 40px tall below `md`, its address field takes no spellcheck or capitals, and the finishing and done lines take focus as they appear. The lab has a story for each state of the form.
