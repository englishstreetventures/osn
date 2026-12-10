---
"@musubi/social": minor
---

On Solid 2 and `@solidjs/router` 2, with the same routes, markup and first paint. Routes are one `createRouter` table with intent preloading, and links are plain `<a>` elements the router claims. Each page and the shell's notices load inside their own `Loading`, so the shell draws while a page's code arrives, as it did. Reads that were `createResource` go through a small `createRead` helper that keeps the last answer while it reads again, reads nothing when its source re-runs to the same value, drops the last answer when a read for another source fails, and never suspends. Each page's route wrapper carries the page's preload, so hovering or focusing a link starts the page's code download, as it did. `PageErrorBoundary` is built on Solid 2's `Errored`, whose reset reruns only what threw, so its Try again mounts the failed page anew and the page reads again, as it did.
