---
"@cire/host": minor
"@cire/vendor": minor
"@cire/landing": minor
"@cire/invites": minor
"@cire/ui": minor
"@tools/e2e": patch
---

Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.
