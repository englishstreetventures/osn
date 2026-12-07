---
"@musubi/social": patch
"@pulse/web": patch
---

Drop `@vitest/coverage-istanbul` and the unit project's `coverage` block. Vitest reads `coverage` only from the root `test` block, so the provider never loaded and no script or CI step asked for coverage. In `@pulse/web`, also delete the unit project's `dangerouslyIgnoreUnhandledErrors`, which Vitest likewise reads only from the root config.
