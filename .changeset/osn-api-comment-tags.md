---
"@osn/api": patch
---

Source comments state what the code does now. The passkey routes' header says a rename needs a step-up token, as the handler already requires, and that delete takes `passkeyDeleteAllowedAmr` (passkey-only by default). The graph and organisation routes no longer call `makeSafeError` `FiberFailure`-aware. Review-finding tags, plan codes and history wording are gone from comments under `src/`. No behaviour changes.
