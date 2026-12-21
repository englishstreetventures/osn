---
"@shared/ui": patch
---

`Input` and `ProfileHandleInput` with `type="search"` draw the browser's clear "×" in the design's own colours: the placeholder colour at rest and the text colour under the pointer, at the field's type size, and the system text colour in a forced-colours theme. The browser still decides when it shows, so a disabled or read-only field shows none. A search field drawn with `controlClass` by hand takes the same look from the new `controlSearchClearClass(fill)`; `controlClass` and `controlInnerClass` return what they did before, so other fields carry none of these classes.
