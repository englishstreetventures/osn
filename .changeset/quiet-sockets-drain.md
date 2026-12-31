---
"@cire/host": patch
---

Two browser tests no longer fail when the machine is busy. The realtime test waits until the last test's socket has gone before the next one starts, and the crop dialog's test reads the closing dialog inside the page.
