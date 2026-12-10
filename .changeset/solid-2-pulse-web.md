---
"@pulse/web": minor
"@tools/e2e": minor
---

Pulse's web app runs on Solid 2 and `@solidjs/router` 2, built by `@solidjs/vite-plugin` in start mode with no server render, in place of SolidStart. The routes are the same ten pages, as one `createRouter` table with intent preloading; links are plain `<a>` elements the router claims, and every path still serves the app shell. Each page loads inside its own `Loading`, so the header draws while a page's code arrives. Reads that were `createResource` go through a small `createRead` helper: Explore and the calendar show their own loading line while they reread after a change, where the shell's shared `Suspense` used to blank the whole page, and Explore's "Failed to load events." line now shows when the feed cannot be read. The E2E support for the Explore screenshots no longer hides SolidStart's dev toolbar, which start mode does not draw.
