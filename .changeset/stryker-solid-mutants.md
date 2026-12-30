---
"@tools/stryker": patch
"@cire/host": patch
"@cire/vendor": patch
---

Mutation runs can mutate a component's markup: Stryker's switches no longer make Solid create a memo where a part reads the prop.
