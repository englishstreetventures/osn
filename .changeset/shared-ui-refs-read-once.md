---
"@shared/ui": patch
---

The popover, the dialog and the dropdown menu read a caller's `ref` as the element arrives, not in the component's body, so Solid's dev build no longer reports an untracked read for each one drawn.
