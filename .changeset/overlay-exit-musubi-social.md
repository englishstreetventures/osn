---
"@musubi/social": patch
---

The step-up sheet's browser tests catch its slide out by `transitionrun` and give it a long exit through `transition-duration`, since the sheet runs no keyframes. New cases check that a step-up sheet whose exit starts after a `transition-delay` hands over its outcome only once it has left, and that Settings' leave question with a 60s exit moves within 2.1s.
