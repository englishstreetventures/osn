---
"@cire/billing": minor
"@cire/landing": minor
"@tools/e2e": patch
"@tools/local-billing": patch
---

Gold costs A$99 and moving from Gold to Crimson costs A$50; Crimson stays A$149. The two changed prices take new lookup keys, `gold_v2` and `crimson_from_gold_v2`, so the plan sync has to run before a Worker with this version can sell them.
