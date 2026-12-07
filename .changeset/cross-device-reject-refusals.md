---
"@osn/api": patch
---

Route tests now check that rejecting a cross-device sign-in refuses a caller with no access token (401) and a wrong secret (400), and that the request stays pending after either.
