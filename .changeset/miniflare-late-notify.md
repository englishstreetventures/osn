---
"@cire/api": patch
---

The API's tests that run on Miniflare no longer fail together when the machine is busy. Miniflare could wake one D1 call with the signal meant for the call before it, and every later call in the file then failed. The tests now take Miniflare from one shared helper that waits for the right reply. Every case in the main D1 file also gets the file's 30-second budget, where newer ones had 5 seconds and could run out on a busy machine. Nothing that ships changes.
