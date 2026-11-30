---
"@cire/theme": patch
"@cire/invites": patch
---

The invite claim form's Turnstile challenge draws in the invite's own scheme, light or dark from the welcome section's surface, instead of the device's. `@cire/theme` adds `toneScheme`; a theme that arrives after the challenge is drawn draws it again unless it is solved.
