---
"@cire/host": patch
---

Split `GuestsStack.browser.test.tsx` into seven files so Vitest runs them side by side, and run the touch-emulation tests in a `browser-touch` project of their own, so the page they leave without hover on Linux is never used by another file.
