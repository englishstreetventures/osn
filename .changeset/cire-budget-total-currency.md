---
"@cire/api": patch
"@cire/host": patch
---

A budget total is saved only in the currency it was typed in. `PUT …/budget/total` requires the `currency` beside the number, and answers 409 `budget_currency_changed`, saving nothing, when the wedding is in another. The Budget page then shows the new currency, keeps the last total typed and says why it was not saved.
