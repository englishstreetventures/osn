---
"@tools/e2e": patch
---

The `cire-soft-shapes` flow opens the host portal's sign-in page again while the sign-in request is still held, rather than aborting that request first, so Chromium's own error page can never cut the load off.
