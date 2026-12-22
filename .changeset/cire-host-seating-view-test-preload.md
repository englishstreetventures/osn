---
"@cire/host": patch
---

The Seating view's test file loads the floor's module before its tests run, so the first test that draws the floor no longer spends its one-second wait on a cold import.
