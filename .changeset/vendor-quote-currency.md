---
"@cire/api": patch
"@cire/host": patch
"@cire/vendor": patch
"@tools/e2e": patch
---

Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency.
