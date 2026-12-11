---
"@tools/e2e": patch
---

`holdOverlay` holds a `Dialog` sheet on its first `transform` or `opacity` transition as it opens (`sheet-in`) or closes (`sheet-out`), since the sheet runs no keyframes.
