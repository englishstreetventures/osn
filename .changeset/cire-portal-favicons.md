---
"@cire/host": minor
"@cire/vendor": minor
"@cire/invites": patch
"@tools/e2e": patch
---

The host and vendor portals show Cire's monogram in the browser tab, the same drawing the landing and invite sites use. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files, and each portal's is cached for a day.
