---
"@cire/host": patch
---

The host portal's browser tests no longer freeze partway through a long list: their Chromium runs without low-priority background work, where a Chromium bug could stop a page for good.
