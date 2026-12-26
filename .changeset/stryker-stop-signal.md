---
"@tools/stryker": patch
---

The mutation runner listens for a stop signal before it starts its child, so a signal sent at once still reaches the child.
