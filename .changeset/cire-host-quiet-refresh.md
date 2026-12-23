---
"@cire/host": patch
"@tools/e2e": patch
---

Refreshing the host portal while signed in no longer flashes "Checking session…" and "Loading weddings…". The portal asks for the session and the weddings at the same time, so it also opens sooner. A load that takes longer than a moment shows a skeleton of the page instead of words.
