---
"@musubi/social": patch
---

The test for Settings' "disconnect an app" control loads the Connected apps section before it starts waiting, so a slow runner no longer fails it.
