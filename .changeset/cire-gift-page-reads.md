---
"@cire/api": minor
"@cire/invites": minor
"@tools/e2e": patch
---

The invitation's gift band and the gift page read less, and sooner.

- `GET /api/invite/:slug/registry/summary` gives a signed-in household the gift list's headline, message, intro and at most four picture names, with no item rows. The invitation's gift band reads it in place of the whole list.
- The gift page sends its list request from the document head, beside the page's script download. The page takes that answer once; every later read goes to the network.
- The gift section's intro text (`registry_body`) reaches only guests who have entered their code: it travels as `intro` in the two signed-in gift reads. The public invite payload carries the section's eyebrow and heading.
