---
"@cire/host": minor
"@cire/vendor": minor
"@shared/design-tokens": minor
"@cire/ui": patch
"@cire/theme": patch
"@shared/ui": patch
"@tools/e2e": patch
"@tools/lab": patch
---

The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

`cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.
