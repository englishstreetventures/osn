---
"@tools/e2e": patch
---

The cire first-paint flow no longer counts a request from the page before against the next frame. It loads `about:blank` between frames, so each frame's count holds what its own page asked for until it was left.
