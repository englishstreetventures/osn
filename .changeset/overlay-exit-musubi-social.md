---
"@musubi/social": patch
---

The step-up sheet's browser tests catch its slide out by `transitionrun` and give it a long exit through `transition-duration`, since the sheet runs no keyframes.
