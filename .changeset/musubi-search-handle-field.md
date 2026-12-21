---
"@musubi/social": patch
---

The rail's search and the `/search` page draw their field with `@shared/ui`'s `ProfileHandleInput`: the "@" sits inside the box, right against the typed text, muted until a character lands, and the placeholder reads "name or handle". On a phone the "@" steps up to 16px with the text. `DESIGN.md` names the part and the clear "×" a search field draws.
