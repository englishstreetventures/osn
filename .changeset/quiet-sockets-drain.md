---
"@cire/host": patch
---

Three browser tests no longer fail when the machine is busy. The realtime test ends by waiting until its page's socket has gone, and the crop dialog's and household menu's tests read the closing panel inside the page.
