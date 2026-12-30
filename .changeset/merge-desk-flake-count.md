---
"@tools/merge-desk": patch
---

The merge desk counts a flaky test only when the test failed and then passed with no new commit. Two pull requests that each break one test no longer open an issue and start a session. When a run passes on its third attempt, every test an earlier attempt failed on counts.
