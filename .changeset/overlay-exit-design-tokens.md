---
"@shared/design-tokens": patch
---

A `Dialog` sheet below `md` no longer runs the `ui-sheet-enter` and `ui-sheet-exit` keyframes: `animate-sheet-in` and `animate-sheet-out` set only its transitions. Kobalte 2.1 unmounts a closed panel at once, and `@shared/ui`'s exit hold keeps a closing sheet drawn while its slide or fade runs, so the keyframes kept nothing on the page. The overlay comments in `tokens.css` now say how a closing panel stays drawn on Kobalte 2.1.
