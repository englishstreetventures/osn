---
"@pulse/web": patch
---

The share sheet's motion test holds its first frame on the first `transform` or `opacity` transition it starts as it opens, since the sheet runs no keyframes.
