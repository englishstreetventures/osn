---
"@cire/invites": patch
"@cire/vendor": patch
"@cire/ui": patch
"@cire/infra": patch
"@cire/build-tools": patch
"@tools/e2e": patch
"@tools/oxlint-house": patch
---

The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.
