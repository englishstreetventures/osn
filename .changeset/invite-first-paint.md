---
"@cire/invites": minor
"@cire/theme": patch
"@cire/vendor": patch
"@tools/e2e": patch
---

A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up, so a guest downloads about 13.5 KB before the first paint where it was about 33.7 KB. An invite with no envelope no longer carries the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back and checks the hero is already painted, and does not move when it arrives.
