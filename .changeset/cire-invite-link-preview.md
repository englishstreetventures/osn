---
"@cire/invites": minor
"@tools/e2e": patch
"@cire/envelope": patch
"@cire/landing": patch
---

A shared invitation link unfurls as a preview card in messaging apps: the page head carries Open Graph and Twitter tags, with the couple's hero photo as the image, or a fixed wax-seal card when there is none. The tab and preview titles use a middle dot in place of the em-dash, and so does the gift page title. The `cire-invite-edges` E2E flow fetches the page as four link-preview crawlers and checks the tags, the image and that no guest data is in the head.

The gift-list page carries the same preview tags, and every preview image has alt text. `@cire/envelope` exports the placeholder seal's wax colours from `@cire/envelope/seal-colours`, which the preview card's script draws with. The hosts' privacy notice says that a messaging app keeps its own copy of a shared link's preview card, which deleting the wedding in Cire does not remove.
