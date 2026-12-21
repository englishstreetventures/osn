---
"@shared/ui": patch
---

Search fields drawn with `controlClass` or `controlInnerClass` (`Input`, `ProfileHandleInput`, and any field built on them) draw the browser's clear "×" in the design's own colours: the placeholder colour at rest and the text colour under the pointer, at the field's type size, and the system text colour in a forced-colours theme. The browser still decides when it shows, so a disabled or read-only field shows none.
