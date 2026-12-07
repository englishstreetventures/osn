---
"@osn/api": patch
---

Source comments state what the code does now. The passkey routes' header says a rename needs a step-up token, as the handler already requires, and that delete takes `passkeyDeleteAllowedAmr` (passkey-only by default). The TOTP module's header names its recovery role beside step-up. The graph and organisation routes no longer call `makeSafeError` `FiberFailure`-aware. Review-finding tags and plan codes are gone from comments under `src/`, and so is the history wording in the comments this change touches. No behaviour changes.
