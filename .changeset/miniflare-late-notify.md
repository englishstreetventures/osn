---
"@cire/api": patch
---

One cause of the API's Miniflare tests failing together on a busy machine is fixed. Miniflare could wake one D1 call with the signal meant for the call before it, and every later call in the file then failed. The tests now take Miniflare from one shared helper that waits for the right reply. Two time budgets grow as well: every case in the main D1 file gets the file's 30 seconds, where newer ones had 5, and the deletion replay file goes from 30 seconds to 120. Nothing that ships changes.
