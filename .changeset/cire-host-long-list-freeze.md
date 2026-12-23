---
"@cire/host": patch
---

The host portal's browser tests no longer freeze partway through a long list: their Chromium runs without best-effort background work, where a bug of its own could stop a page for good.
