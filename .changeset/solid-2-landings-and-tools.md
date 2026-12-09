---
"@musubi/landing": minor
"@pulse/landing": minor
"@tools/lab": minor
"@tools/metrics": minor
---

On Solid 2, with the same markup and motion. `@pulse/landing`'s background field finds its dots on the first frame after it redraws them, since Solid 2 draws a write on its next flush. In `@tools/lab`, a canvas story's `setup` runs under the canvas component, so the effects it makes follow the story's args and stop when it unmounts, and the stories that press a button on mount press it a microtask later. `@tools/metrics` charts redraw when their width changes, as before.
