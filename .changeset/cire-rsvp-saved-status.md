---
"@cire/invites": patch
"@shared/toast": patch
"@tools/e2e": patch
---

The invite says "Your RSVP for … has been saved." from a live region at the root of the page, once no RSVP sheet is open, in all three frames. It says it for every save, one of the same reply included, and for a guest who closes the sheet before the save lands. A save that ends after its sheet has closed shows a toast: that it was saved, or why it was not. A household that has signed out meanwhile is shown and told nothing. The toast for a landed save is silent to a screen reader, so the save is said once, and it uses the same words. The "Saved" label holds for at least 300ms. `politeness` on a toast takes `"off"`, for a message the page says aloud somewhere else; an error toast keeps its alert role.
