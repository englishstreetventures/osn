---
"@tools/e2e": patch
---

The cire first-paint flow no longer counts a request from the page before against the next frame. It reads where a frame's requests start after `about:blank` has loaded.
