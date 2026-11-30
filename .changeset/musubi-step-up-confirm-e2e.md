---
"@tools/e2e": patch
---

`musubi-org-detail` removes the member through the confirmation sheet: Cancel first, which removes nobody and gives focus back to Remove, then the sheet's Remove; it checks that no browser dialog asks anything through the removal and the organisation's deletion.
