---
"@cire/invites": minor
"@cire/theme": patch
"@cire/ui": patch
"@cire/vendor": patch
"@tools/e2e": patch
---

A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.
