---
"@cire/api": minor
"@cire/invites": minor
"@tools/e2e": patch
---

The invitation's gift band and the gift page read less, and sooner.

- `GET /api/invite/:slug/registry/summary` gives a signed-in household the gift list's headline, message, intro and at most four picture names, with no item rows. The invitation's gift band reads it in place of the whole list.
- The gift page sends its list request, and the household's in a browser that has claimed, from the document head, beside the page's script download. The page takes each answer once; every later read goes to the network.
- The gift page paints the list together with the household's reservations, address and Reserve controls. When that second read fails, it says so in its own words.
- One live region tells a screen reader that the list is opening, locked, closed or out of reach.
- A read that is still out when a guest signs out is dropped, on the invitation and on the gift page.
- A gift picture that fails to load leaves no frame in the invitation's gift band, and a long headline wraps inside a phone screen.
- The household's own reservations are read through the index on the household.
- The gift section's intro text (`registry_body`) reaches only guests who have entered their code: it travels as `intro` in the two signed-in gift reads. The public invite payload carries the section's eyebrow and heading.
