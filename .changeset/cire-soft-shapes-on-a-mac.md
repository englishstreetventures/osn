---
"@tools/e2e": patch
---

`cire-soft-shapes` passes on a Mac. Its desktop window is 1425 px wide (`CIRE_DESKTOP`), so the host portal's page stays under its 90rem step with a scrollbar that takes no width, as it does with CI's 15 px one.
