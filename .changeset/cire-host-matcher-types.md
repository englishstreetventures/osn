---
"@cire/host": patch
"@cire/vendor": patch
---

The type check reads jest-dom's matcher types before any test file, so a browser test may sort anywhere without a reference line of its own.
