---
"@tools/e2e": patch
---

The Musubi surface checks measure the rail search's box at 36px, not the input inside its edge, and `/search`'s box at 44px on a phone, with its "@" at the input's 16px. The org flow checks that `/search` focuses its field, that Escape and the clear "×" empty the rail's field and close its list, and that a pasted leading "@" drops from it; the create dialog's label gap is measured to the Handle's box.
