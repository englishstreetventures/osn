---
"@musubi/social": minor
"@osn/auth-ui": patch
"@shared/ui": patch
"@tools/e2e": patch
---

While Musubi signs someone in to one of our own apps, the page draws the moving orb above the app's name and says "Signing you in…", then "Taking you back…". Other companies' apps, and every other wait on the page, keep the words they had. `@shared/ui` and `@osn/auth-ui` change only what they say about where the orb goes.
