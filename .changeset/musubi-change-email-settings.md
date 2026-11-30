---
"@musubi/social": minor
"@osn/auth-ui": patch
"@tools/lab": patch
---

The Security tab of Musubi's Settings changes the account's email: `ChangeEmailForm` mounts last, after the sessions. A change reads the sessions and passkeys again, and the Account tab shows the new address, with "Change it in Security." under the field; Handle, Email and Profile ID are named by their labels, and the tab's sign-in note speaks of security, not only passkeys. In `@osn/auth-ui`, `ChangeEmailForm`'s "Send a link" is 40px tall below `md`, its address field takes no spellcheck or capitals, the finishing and done lines take focus as they appear, and the done line draws the address as the wait does, so a long one breaks inside a phone's column. The lab has a story for each state of the form, a long address among them.
