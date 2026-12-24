---
"@cire/invites": patch
"@musubi/landing": patch
"@pulse/landing": patch
---

Move jsdom from 30.0.1 to 31.0.1. The crop tests in `@cire/invites` now compare
the parsed ratio and percentages instead of the engine's spelling of them, so
they read the same in jsdom and in Chrome.
