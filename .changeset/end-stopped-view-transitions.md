---
"@cire/ui": patch
"@cire/host": patch
"@cire/vendor": patch
"@cire/waves": patch
"@tools/e2e": patch
---

A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.
