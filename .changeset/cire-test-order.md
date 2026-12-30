---
"@cire/host": patch
"@cire/api": patch
---

The change history's date test passes in an `en_AU` locale, and the money tests drop the formatters they build with a swapped `Intl`, so the tests after them read their own.
