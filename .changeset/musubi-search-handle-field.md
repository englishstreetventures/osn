---
"@musubi/social": patch
---

The rail's search and the `/search` page draw their field with `@shared/ui`'s `ProfileHandleInput`: the "@" sits inside the box, right against the typed text, muted until a character lands, and the placeholder reads "name or handle". Both fields drop a typed or pasted leading "@" as it lands, so the field never shows two. The create-organisation dialog's Handle draws with `UsernameInput`, so its "@" sits inside the box as on every other handle field. On a phone the "@" steps up to 16px with the text. `DESIGN.md` names the parts, the "@" strip and the clear "×" a search field draws.
