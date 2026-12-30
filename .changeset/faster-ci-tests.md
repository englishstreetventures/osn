---
"@cire/host": patch
---

Speed up the slowest `@cire/host` browser test files by avoiding redundant portal mounts, viewport/media resets, and canvas re-encoding.
