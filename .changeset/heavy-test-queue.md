---
"@tools/stryker": patch
"@tools/e2e": patch
"@cire/api": patch
"@cire/infra": patch
---

Mutation runs and end-to-end runs on a Mac wait for one turn shared by every worktree. A mutation run starts four test runners, three for `@cire/api`, and gives each mutant at least 30 seconds beyond its expected time, so a busy machine does not report mutants as killed by timing them out. A second stop signal within 15 seconds does not cut short the end-to-end suite's shutdown.
