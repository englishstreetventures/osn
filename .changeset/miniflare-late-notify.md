---
"@cire/api": patch
---

The API's tests that run on Miniflare no longer fail together when the machine is busy. Miniflare could wake one D1 call with the signal meant for the call before it, and every later call in the file then failed. The tests now take Miniflare from one shared helper that waits for the right reply. Nothing that ships changes.
