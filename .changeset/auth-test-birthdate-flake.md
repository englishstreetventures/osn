---
"@osn/api": patch
---

The auth store test checks for the birthdate without the random digests and expiry, so a digest that holds `1990` no longer fails it.
