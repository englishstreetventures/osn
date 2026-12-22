---
"@cire/host": patch
"@musubi/landing": patch
"@pulse/landing": patch
---

Eliminate Solid strict-read untracked warnings in `StatusMark` and `RsvpView` that flooded browser test logs, relax the contended `seating-floor` timing threshold, and enforce `check-astro-fonts` on `@musubi/landing` and `@pulse/landing` builds.
