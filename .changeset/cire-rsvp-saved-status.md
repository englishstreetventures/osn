---
"@cire/invites": patch
"@shared/toast": patch
"@tools/e2e": patch
---

The invite says "Your RSVP for … has been saved." from a live region at the root of the page, once the RSVP sheet has closed, in all three frames. It says it for every save, one of the same reply included, and for a guest who closes the sheet while it reads "Saved". The toast shown with it is silent to a screen reader, so the save is said once. The "Saved" label holds for at least 300ms. `politeness` on a toast takes `"off"`, for a message the page says aloud somewhere else.
