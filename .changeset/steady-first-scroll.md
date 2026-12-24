---
"@cire/invites": patch
---

The invite header's browser tests wait for two frames at the top of the page
after each test. Chromium sends no `scroll` event when a page that emptied
returns to the offset it was last drawn at before two frames have passed, so
a scroll test could fail the next one. The scroll cue itself is unchanged.
